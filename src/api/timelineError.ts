/** Messages explicitly approved for display by the timeline export workflow. */
export class TimelineSaveError extends Error {
  constructor(message: string, public readonly reason: 'permission' | 'cancel' | 'failed' = 'failed') { super(message) }
}
