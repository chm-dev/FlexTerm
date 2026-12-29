// Display only, by path shape not host: only unambiguously Windows-local
// paths (drive-letter or UNC) get backslashes; POSIX/relative paths pass
// through. Raw `pwd` still drives the Explorer opener and cwd inheritance.
const WINDOWS_PATH = /^(?:[A-Za-z]:|\\\\|\/\/)/;

export function formatDisplayPath(cwd) {
  if (typeof cwd !== 'string' || cwd === '') return '';
  return WINDOWS_PATH.test(cwd) ? cwd.replace(/\//g, '\\') : cwd;
}
