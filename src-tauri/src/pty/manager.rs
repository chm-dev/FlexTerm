//! The terminal registry. `create_terminal` is not atomic with respect
//! to a concurrent `close_terminal`, so an id is *reserved* with a
//! `Starting` slot before the spawn runs — otherwise a mount/unmount
//! thrash would leak a shell.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use super::session::{Sinks, Terminal};

/// Shared sink holder: the Channels a terminal pushes into. Created by
/// the `create_terminal` that spawns, and reachable from the `Starting`
/// slot so a recreate mid-spawn can swap in its own Channels instead
/// of having them dropped.
pub type SinksHolder = Arc<Mutex<Option<Sinks>>>;

enum Slot {
    /// Reserved by a `create_terminal` that has not finished spawning.
    Starting {
        generation: u64,
        close_on_start: AtomicBool,
        /// Set when the terminal finished before `install` landed; `install`
        /// then tears it down instead of publishing a dead `Ready` slot.
        exited: AtomicBool,
        sinks: SinksHolder,
    },
    Ready {
        generation: u64,
        terminal: Arc<Terminal>,
    },
}

pub enum Reserve {
    /// Result of [`Manager::reserve`].
    Reserved,
    Ready(Arc<Terminal>),
    /// A live terminal already owns the id; swap its sinks and do not spawn.
    Starting(SinksHolder),
}

/// Cheap to clone (an `Arc`); the waiter thread holds a copy so it can
/// remove its own entry when the shell exits.
#[derive(Clone)]
pub struct Manager {
    inner: Arc<Inner>,
}

struct Inner {
    slots: Mutex<HashMap<String, Slot>>,
    generation: AtomicU64,
}

impl Manager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Inner {
                slots: Mutex::new(HashMap::new()),
                generation: AtomicU64::new(0),
            }),
        }
    }

    /// Ids can be reused by the renderer, so every reservation is stamped
    /// with a generation and only the owner of that generation may act.
    pub fn next_generation(&self) -> u64 {
        self.inner.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Reserves `id`, recording `sinks` so a concurrent recreate can reach
    /// the in-flight spawn's Channels.
    /// Returns [`Reserve::Reserved`] when the slot was created (the caller
    /// must spawn and `install`), or tells the caller an id is already
    /// owned so it can swap sinks instead of spawning again.
    pub fn reserve(&self, id: &str, generation: u64, sinks: SinksHolder) -> Reserve {
        let mut slots = self.inner.slots.lock().unwrap();
        match slots.get(id) {
            Some(Slot::Ready { terminal, .. }) => Reserve::Ready(Arc::clone(terminal)),
            Some(Slot::Starting { sinks, .. }) => Reserve::Starting(Arc::clone(sinks)),
            None => {
                slots.insert(
                    id.to_owned(),
                    Slot::Starting {
                        generation,
                        close_on_start: AtomicBool::new(false),
                        exited: AtomicBool::new(false),
                        sinks,
                    },
                );
                Reserve::Reserved
            }
        }
    }

    pub fn ready(&self, id: &str) -> Option<Arc<Terminal>> {
        let slots = self.inner.slots.lock().unwrap();
        match slots.get(id) {
            Some(Slot::Ready { terminal, .. }) => Some(Arc::clone(terminal)),
            _ => None,
        }
    }

    /// Installs a spawned terminal. Returns the terminal to tear down if
    /// the reservation was closed (or replaced) while the spawn was in
    /// flight; `None` means it is live.
    pub fn install(
        &self,
        id: &str,
        generation: u64,
        terminal: Arc<Terminal>,
    ) -> Option<Arc<Terminal>> {
        let mut slots = self.inner.slots.lock().unwrap();

        let ours = matches!(
            slots.get(id),
            Some(Slot::Starting { generation: g, .. }) if *g == generation
        );

        if !ours {
            return Some(terminal);
        }

        // Re-check under the same lock: the shell may have exited (or the
        // slot been closed) while the spawn was in flight — publishing
        // `Ready` then would strand a dead terminal.
        let must_tear_down = match slots.get(id) {
            Some(Slot::Starting {
                close_on_start,
                exited,
                ..
            }) => close_on_start.load(Ordering::SeqCst) || exited.load(Ordering::SeqCst),
            _ => false,
        };

        if must_tear_down {
            slots.remove(id);
            return Some(terminal);
        }

        slots.insert(
            id.to_owned(),
            Slot::Ready {
                generation,
                terminal: Arc::clone(&terminal),
            },
        );
        None
    }

    /// Removes the entry if it is still the one this generation created,
    /// and hands back the terminal so the caller can decide what to do.
    pub fn remove(&self, id: &str, generation: u64) -> Option<Arc<Terminal>> {
        let mut slots = self.inner.slots.lock().unwrap();
        if matches!(
            slots.get(id),
            Some(Slot::Starting { generation: g, .. }) if *g == generation
        ) {
            // Shell finished before `install`: keep the slot so `install` can
            // see the exit, and flag it for teardown there.
            if let Some(Slot::Starting { exited, .. }) = slots.get_mut(id) {
                exited.store(true, Ordering::SeqCst);
            }
            return None;
        }
        let owned = matches!(
            slots.get(id),
            Some(Slot::Ready { generation: g, .. }) if *g == generation
        );
        if !owned {
            return None;
        }
        match slots.remove(id) {
            Some(Slot::Ready { terminal, .. }) => Some(terminal),
            _ => None,
        }
    }

    /// Closes a terminal, or marks an in-flight spawn to close as soon
    /// as it lands. Returns `false` if there was nothing to close.
    pub fn close(&self, id: &str) -> bool {
        let slot = {
            let mut slots = self.inner.slots.lock().unwrap();
            slots.remove(id)
        };

        match slot {
            Some(Slot::Ready { terminal, .. }) => {
                terminal.close();
                true
            }
            Some(Slot::Starting { close_on_start, .. }) => {
                close_on_start.store(true, Ordering::SeqCst);
                true
            }
            None => false,
        }
    }

    /// Teardown for window close and app exit. Deliberately does not join
    /// the PTY threads: the process is going away and closing the ConPTY
    /// is what ends the shell.
    pub fn close_all(&self) {
        let slots = std::mem::take(&mut *self.inner.slots.lock().unwrap());
        for (_, slot) in slots {
            match slot {
                Slot::Ready { terminal, .. } => terminal.close(),
                Slot::Starting { close_on_start, .. } => {
                    close_on_start.store(true, Ordering::SeqCst);
                }
            }
        }
    }

    /// Restart retention: snapshot every live terminal's current cwd,
    /// for the capture run before `close_all` tears the PTYs down. `None`
    /// cwd = the shell reported nothing yet; `Starting` slots are
    /// in-flight spawns with no shell to ask, so they are skipped too.
    pub fn live_cwds(&self) -> Vec<(String, Option<String>)> {
        // Snapshot only the `Arc`s under the lock: `cwd()` does /proc/PEB
        // I/O, and holding the registry lock across it would stall every
        // other terminal's reserve/install/close.
        let live: Vec<(String, Arc<Terminal>)> = {
            let slots = self.inner.slots.lock().unwrap();
            slots
                .iter()
                .filter_map(|(id, slot)| match slot {
                    Slot::Ready { terminal, .. } => Some((id.clone(), Arc::clone(terminal))),
                    Slot::Starting { .. } => None,
                })
                .collect()
        };
        live.into_iter()
            .map(|(id, terminal)| (id, terminal.cwd()))
            .collect()
    }

    /// Is `(id, generation, pid)` still the live terminal? The cwd watcher
    /// checks this before every poll/emit so a closed or recreated
    /// terminal (same id, newer generation) never emits for its successor.
    pub fn is_current(&self, id: &str, generation: u64, pid: u32) -> bool {
        let slots = self.inner.slots.lock().unwrap();
        matches!(
            slots.get(id),
            Some(Slot::Ready { generation: g, terminal }) if *g == generation && terminal.pid == pid
        )
    }

    #[allow(dead_code)]
    pub fn len(&self) -> usize {
        self.inner.slots.lock().unwrap().len()
    }

    #[allow(dead_code)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl Default for Manager {
    fn default() -> Self {
        Self::new()
    }
}
