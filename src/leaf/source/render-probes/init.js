addEventListener("error", (event) => {
  if (event.error) return;
  const title = window !== window.top && document.title;
  globalThis.__leafWindowError?.({
    text: title ? `${event.message} — frame “${title}”` : event.message,
    resizeLoop: event.message.startsWith("ResizeObserver loop"),
  });
});
