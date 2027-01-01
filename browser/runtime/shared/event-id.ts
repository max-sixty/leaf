/* A user event's id, which the browser and admission each read from its gesture's `attempt`
   (server/records/events.md): the attempt's last 16 characters, 64 random bits of the
   browser's own (`randomId`). */
export const deriveEventId = (attempt: string): string => attempt.slice(-16);
