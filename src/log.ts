function write(stream: NodeJS.WriteStream, message: string): void {
  stream.write(`${message}\n`);
}

export const log = {
  out: (message: string): void => write(process.stdout, message),
  info: (message: string): void => write(process.stderr, message),
  warn: (message: string): void => write(process.stderr, `warning: ${message}`),
  error: (message: string): void => write(process.stderr, `error: ${message}`),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
