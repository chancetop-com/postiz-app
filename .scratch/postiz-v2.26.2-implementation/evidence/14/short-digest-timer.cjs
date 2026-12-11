// Keep both bundles' timers durable and shorten only the one-hour collection window.
exports.interceptors = () => ({
  outbound: [{
    startTimer(input, next) {
      return next({ ...input, durationMs: input.durationMs === 3_600_000 ? 1000 : input.durationMs });
    },
  }],
});
