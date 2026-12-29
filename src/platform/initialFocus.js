// Launch focus must not steal: only proceed while `activeElement` is
// still null/body (the user has not clicked in during the retry window).
export function shouldTakeInitialFocus(activeEl, bodyEl) {
  if (activeEl == null) return true;
  if (bodyEl != null && activeEl === bodyEl) return true;
  return false;
}
