import type { Failure } from '$contracts/api';

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly errors: string[] = []) {
    super(message);
  }
}

export function message(reason: unknown) {
  return reason instanceof RequestError ? reason.message : 'Could not connect. Please try again.';
}

export async function request<T>(url: string, options: RequestInit = {}, send = fetch): Promise<T> {
  const response = await send(url, options);
  const data: (Failure & { errors?: string[]; retryAfterSec?: number }) | (T & { ok?: true }) = await response.json();
  if (data.ok === false) {
    const retry = data.retryAfterSec ? ' Try again in ' + data.retryAfterSec + ' seconds.' : '';
    throw new RequestError(data.error + retry, response.status, data.errors);
  }
  if (!response.ok) throw new RequestError('Something went wrong. Please try again.', response.status);
  return data;
}

export function post<T>(url: string, body: Record<string, string>) {
  return request<T>(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}
