/** A problem the member can understand and solve. Its message is shown as it is. Every other error is logged and shown as a reference. */
export class UserError extends Error { override readonly name = 'UserError'; }
