/** The thread that waits for a contended lock (`file-lock.ts`, `queueExclusive`). */
import { LOCK_EX, openFlock } from "./flock";

declare const self: {
  postMessage(errno: number): void;
  onmessage: (event: MessageEvent<number>) => void;
};

self.onmessage = ({ data: fd }) => {
  self.postMessage(
    openFlock(process.platform as "darwin" | "linux").flock(fd, LOCK_EX),
  );
};
