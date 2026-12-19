export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly rawOutput?: string;

  constructor(code: string, message: string, exitCode = 1, rawOutput?: string) {
    super(message ? `${code} ${message}` : code);
    this.name = 'CliError';
    this.code = code;
    this.exitCode = exitCode;
    this.rawOutput = rawOutput;
  }
}

export function isCliError(err: unknown): err is CliError {
  return err instanceof CliError;
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
