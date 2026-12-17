export class MediaThrottle extends Error {
  constructor(readonly until: Date) {
    super('Media request throttled');
  }
}
