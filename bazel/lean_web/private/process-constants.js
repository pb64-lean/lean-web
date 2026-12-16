// Importing Web initializes ProcessGuard.Posix.Constants even in browser applications.
addToLibrary({
  lean_process_guard_o_nofollow_raw: (unit) => {{{ cDefs.O_NOFOLLOW }}},
  lean_process_guard_o_directory_raw: (unit) => {{{ cDefs.O_DIRECTORY }}},
  lean_process_guard_o_noctty_raw: (unit) => {{{ cDefs.O_NOCTTY }}},
  lean_process_guard_sock_cloexec_raw: (unit) => {{{ cDefs.SOCK_CLOEXEC }}},
})
