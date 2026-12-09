/**
 * A render is "pending" from the moment it is requested (including the engine's debounce) until
 * a result for the latest requested settings arrives. Results of older settings do not end it.
 * Both keys are renderKey values.
 */
export function pendingAfterResult(pending: boolean, resultKey: string, sentKey: string): boolean {
  return pending && resultKey !== sentKey;
}
