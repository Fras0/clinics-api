import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestLogContext {
  requestId: string;
  userId?: string;
  sessionId?: string;
  credentialId?: string;
}

const storage = new AsyncLocalStorage<RequestLogContext>();

export function runWithRequestContext<T>(context: RequestLogContext, work: () => T): T {
  return storage.run(context, work);
}

export function getRequestContext(): RequestLogContext | undefined {
  return storage.getStore();
}

export function setRequestAuthContext(input: {
  userId: string;
  sessionId: string;
  credentialId: string;
}): void {
  const current = storage.getStore();
  if (current === undefined) {
    return;
  }
  current.userId = input.userId;
  current.sessionId = input.sessionId;
  current.credentialId = input.credentialId;
}
