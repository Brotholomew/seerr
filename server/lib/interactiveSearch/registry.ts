const activeInteractiveRequests = new Set<number>();

function isValidRequestId(requestId: number): boolean {
  return (
    typeof requestId === 'number' &&
    Number.isInteger(requestId) &&
    requestId > 0
  );
}

export function markInteractiveRequest(requestId: number): void {
  if (!isValidRequestId(requestId)) {
    return;
  }

  activeInteractiveRequests.add(requestId);
}

export function clearInteractiveRequest(requestId: number): void {
  if (!isValidRequestId(requestId)) {
    return;
  }

  activeInteractiveRequests.delete(requestId);
}

export function isInteractiveRequest(requestId: number): boolean {
  return (
    isValidRequestId(requestId) && activeInteractiveRequests.has(requestId)
  );
}

export function clearAllInteractiveRequests(): void {
  activeInteractiveRequests.clear();
}
