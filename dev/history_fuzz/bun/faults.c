/* Ends a Leaf process on Bun at its nth file operation, as faults.py does in Python.
 *
 * Bun makes many of its system calls itself, so wrapping libc would miss them. A seccomp
 * filter turns the file operations into SIGSYS instead, and the handler counts each one
 * that touches the history's folder, ends or stops the process there, or makes the call
 * from a page the filter lets through.
 *
 *   HISTORY_FUZZ_ROOT  the history's folder
 *   HISTORY_FUZZ_ARM   the trigger the page's server (`_serve`) counts down
 *   HISTORY_FUZZ_CMD   the trigger the command counts down, whose parent is
 *   HISTORY_FUZZ_BY    the player's process
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <ucontext.h>
#include <unistd.h>

#define GATE 0x100000000UL
typedef long (*gate_t)(long, long, long, long, long, long, long);
static char trigger[4096], root[4096];
static size_t rootlen;
static volatile int busy;

/* gate(nr,a,b,c,d,e,f): mov rax,rdi; rdi=rsi; rsi=rdx; rdx=rcx; r10=r8; r8=r9; r9=[rsp+8] */
static const unsigned char code[] = {
    0x48, 0x89, 0xf8, 0x48, 0x89, 0xf7, 0x48, 0x89, 0xd6, 0x48, 0x89, 0xca, 0x4d,
    0x89, 0xc2, 0x4d, 0x89, 0xc8, 0x4c, 0x8b, 0x4c, 0x24, 0x08, 0x0f, 0x05, 0xc3};
#define G(n, a, b, c, d) ((gate_t)GATE)(n, (long)(a), (long)(b), (long)(c), (long)(d), 0, 0)

static int ours(const char *path) {
  if (path[0] != '/') return 1;
  if (strncmp(path, root, rootlen)) return 0;
  const char *rest = path + rootlen;
  return strncmp(rest, "/.bun", 5) && strncmp(rest, "/.cache", 7) &&
         strncmp(rest, "/out/", 5) && strncmp(rest, "/arm", 4);
}
static int ours_fd(long fd) {
  char link[64], path[4096];
  snprintf(link, sizeof link, "/proc/self/fd/%ld", fd);
  long n = readlink(link, path, sizeof path - 1);
  if (n <= 0) return 0;
  path[n] = 0;
  return path[0] == '/' && ours(path);
}
static int concerns(long nr, greg_t *r) {
  switch (nr) {
  case SYS_open: case SYS_unlink: case SYS_mkdir: case SYS_rename: case SYS_link:
    return ours((char *)r[REG_RDI]) || (nr == SYS_rename && ours((char *)r[REG_RSI]));
  case SYS_openat: case SYS_unlinkat: case SYS_mkdirat: case SYS_renameat:
  case SYS_renameat2: case SYS_linkat:
    return ours((char *)r[REG_RSI]);
  default:
    return ours_fd(r[REG_RDI]);
  }
}
/* 0 to go on, or b(efore) a(fter) h(alf) s(hort) p(ause) */
static int tick(int append) {
  char buf[64];
  int how = 0;
  while (__sync_lock_test_and_set(&busy, 1)) usleep(50);
  long fd = G(SYS_openat, AT_FDCWD, trigger, O_RDONLY | O_CLOEXEC, 0);
  if (fd < 0) goto out;
  long n = read(fd, buf, sizeof buf - 1);
  close(fd);
  if (n <= 0) goto out;
  buf[n] = 0;
  int left; char word[16];
  if (sscanf(buf, "%d %15s", &left, word) != 2) goto out;
  int torn = word[0] == 'h' || word[0] == 's';
  if (torn && !append) goto out;
  if (left > 1) {
    fd = G(SYS_openat, AT_FDCWD, trigger, O_WRONLY | O_TRUNC | O_CLOEXEC, 0);
    if (fd >= 0) { n = snprintf(buf, sizeof buf, "%d %s", left - 1, word); if (write(fd, buf, n)) {} close(fd); }
    goto out;
  }
  G(SYS_unlink, trigger, 0, 0, 0);
  how = word[0];
out:
  __sync_lock_release(&busy);
  if (how) {
    /* Say that a fault was really played. */
    char log[4200];
    snprintf(log, sizeof log, "%s/arm.played", root);
    fd = G(SYS_openat, AT_FDCWD, log, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0600);
    if (fd >= 0) { char c[2] = {how, '\n'}; if (write(fd, c, 2)) {} close(fd); }
  }
  return how;
}
static void on_sys(int sig, siginfo_t *info, void *ctx) {
  int saved = errno;
  greg_t *r = ((ucontext_t *)ctx)->uc_mcontext.gregs;
  long nr = info->si_syscall, len = r[REG_RDX];
  int how = 0;
  if (trigger[0] && concerns(nr, r)) how = tick(nr == SYS_pwrite64);
  if (how == 'p') kill(getpid(), SIGSTOP);
  if (how == 'b') kill(getpid(), SIGKILL);
  if (nr == SYS_pwrite64 && how == 'h') len /= 2;
  if (nr == SYS_pwrite64 && how == 's') len -= 1;
  r[REG_RAX] = ((gate_t)GATE)(nr, r[REG_RDI], r[REG_RSI], len, r[REG_R10], r[REG_R8], r[REG_R9]);
  if (how && how != 'p') { kill(getpid(), SIGKILL); for (;;) pause(); }
  errno = saved;
}
__attribute__((naked)) static void restore(void) { __asm__("mov $15, %eax; syscall"); }
__attribute__((constructor)) static void begin(void) {
  void *page = mmap((void *)GATE, 4096, PROT_READ | PROT_WRITE,
                    MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
  if (page != (void *)GATE) _exit(99);
  memcpy(page, code, sizeof code);
  mprotect(page, 4096, PROT_READ | PROT_EXEC);
  struct sigaction act = {0};
  act.sa_sigaction = on_sys;
  act.sa_flags = SA_SIGINFO | SA_NODEFER | SA_RESTART;
  sigaction(SIGSYS, &act, 0);
  /* A process that an armed one started has the filter already, so its own goes in by the gate. */
  struct { void *handler; unsigned long flags; void *restorer; unsigned long mask; } raw =
      {on_sys, SA_SIGINFO | SA_NODEFER | SA_RESTART | 0x04000000, restore, 0};
  G(SYS_rt_sigaction, SIGSYS, &raw, 0, 8);
  char line[8192] = {0};
  int fd = syscall(SYS_openat, AT_FDCWD, "/proc/self/cmdline", O_RDONLY);
  long n = fd < 0 ? 0 : read(fd, line, sizeof line - 1);
  if (fd >= 0) close(fd);
  int server = 0, leaf = 0;
  for (long i = 0; i < n; i += strlen(line + i) + 1) {
    server |= !strcmp(line + i, "_serve");
    /* What `bin/leaf` runs. With another name here no fault is ever played. */
    static const char runs[] = "server/platform/start.js";
    long own = strlen(line + i), its = sizeof runs - 1;
    leaf |= own > its && !strcmp(line + i + own - its, runs);
  }
  const char *at = getenv("HISTORY_FUZZ_ROOT"), *by = getenv("HISTORY_FUZZ_BY");
  if (at) { strncpy(root, at, sizeof root - 1); rootlen = strlen(root); }
  const char *t = !leaf ? 0 : server ? getenv("HISTORY_FUZZ_ARM")
                  : by && atoi(by) == getppid() ? getenv("HISTORY_FUZZ_CMD") : 0;
  if (at && t) strncpy(trigger, t, sizeof trigger - 1);
  /* What an armed process starts keeps its filter, and has this handler for it. */
  if (!trigger[0]) return;
#define NR(x) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, x, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_TRAP)
#define CREATES(x, arg) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, x, 0, 4), \
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[arg])), \
    BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, O_CREAT, 0, 1), \
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_TRAP), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)
  struct sock_filter f[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, instruction_pointer) + 4),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 1, 0, 3),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, instruction_pointer)),
      BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 4096, 1, 0),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
      NR(SYS_rename), NR(SYS_renameat), NR(SYS_renameat2), NR(SYS_fsync), NR(SYS_fdatasync),
      NR(SYS_pwrite64), NR(SYS_unlink), NR(SYS_unlinkat), NR(SYS_mkdir), NR(SYS_mkdirat),
      NR(SYS_link), NR(SYS_linkat), NR(SYS_ftruncate),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_rt_sigaction, 0, 4),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SIGSYS, 0, 1),
      /* Bun's own handler for SIGSYS would take this one's place. It is told it did, with no
         signal, since Bun sets handlers with every signal blocked as it starts a child. */
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
      CREATES(SYS_openat, 2), CREATES(SYS_open, 1),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)};
  struct sock_fprog prog = {sizeof f / sizeof *f, f};
  prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0);
  if (syscall(SYS_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &prog)) _exit(98);
}
