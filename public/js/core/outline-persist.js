/**
 * 防抖项目保存调度器：将每次待存快照绑定到发起时的 projectId，
 * 确保切书、登出、页面隐藏或手动同步前先精确落盘原书内容，绝不跨书覆盖。
 */
export function createDebouncedProjectSaver({ delayMs = 360, onFlush, onPendingChange } = {}) {
  let timer = null;
  let pending = null;

  const notifyPending = (flag) => {
    try {
      onPendingChange?.(Boolean(flag));
    } catch {
      // ignore UI callback error
    }
  };

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (expectedProjectId = null) => {
    clearTimer();
    if (!pending) return false;
    if (expectedProjectId && pending.projectId !== expectedProjectId) return false;
    const job = pending;
    pending = null;
    notifyPending(false);
    onFlush?.(job.projectId, job.snapshot);
    return true;
  };

  const schedule = (projectId, snapshot) => {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) return;
    if (pending && pending.projectId !== cleanId) {
      flush();
    }
    pending = { projectId: cleanId, snapshot, scheduledAt: Date.now() };
    notifyPending(true);
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, Math.max(0, Number(delayMs) || 0));
  };

  const cancel = () => {
    clearTimer();
    const had = Boolean(pending);
    pending = null;
    if (had) notifyPending(false);
  };

  return {
    schedule,
    flush,
    cancel,
    isPending: () => Boolean(pending),
    getPendingProjectId: () => pending?.projectId || null
  };
}
