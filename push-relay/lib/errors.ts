/** A failure with the HTTP status the caller should see. The message never contains a token or a secret. */
export class RelayError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "RelayError";
    this.status = status;
  }
}
