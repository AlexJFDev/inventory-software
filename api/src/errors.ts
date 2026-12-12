export class AppError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const badRequest = (msg: string) => new AppError(400, 'bad_request', msg);
export const notFound = (what: string, id: unknown) =>
  new AppError(404, 'not_found', `${what} ${String(id)} not found`);
export const conflict = (msg: string) => new AppError(409, 'conflict', msg);
