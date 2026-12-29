// Unconditional so `cargo tauri dev` also runs without a console window.
// Trade-off: `eprintln!` goes nowhere unless a console is attached.
#![windows_subsystem = "windows"]

fn main() {
    flexterm::run();
}
