// Three owns GPU resource recreation. This adapter restores our application's
// render gate only after Three's earlier canvas listener has handled restore.
const owners = new WeakMap();

export function installGraphicsContextRecovery(world) {
  const {canvas, renderer} = world;
  owners.get(canvas)?.dispose();
  let disposed = false, scheduled = null, revision = 0, restoredRevision = -1;
  const extension = renderer.getContext().getExtension('WEBGL_lose_context');
  const current = () => !disposed && owners.get(canvas) === controller;
  const cancel = () => {if (scheduled !== null) cancelAnimationFrame(scheduled); scheduled = null;};
  const fail = message => {
    world.contextLost = true;
    world.contextRecoveryState = 'failed';
    canvas.dispatchEvent(new CustomEvent('world-error', {detail: message}));
    return {ok: false, pending: false, reason: 'render_failed'};
  };
  const restore = () => {
    if (!current()) return {ok: false, pending: false, reason: 'replaced_or_disposed'};
    if (renderer.getContext().isContextLost()) return {ok: false, pending: true, reason: 'context_still_lost'};
    cancel();
    if (!world.contextLost && restoredRevision === revision) {world.contextRecoveryState = 'ready'; return {ok: true, pending: false};}
    try {
      world.contextLost = false;
      world.contextRecoveryState = 'rendering';
      renderer.resetState();
      // The context has changed, so any cached depth map must be recreated.
      for (const key of ['map', 'mapPass']) if (world.sun?.shadow?.[key]) {
        world.sun.shadow[key].dispose();
        world.sun.shadow[key] = null;
      }
      renderer.shadowMap.needsUpdate = true;
      if (world.sun?.shadow) world.sun.shadow.needsUpdate = true;
      world.shadowCache?.invalidate('context-restored');
      world.clockLighting?.restoreContext?.();
      world.scene?.updateMatrixWorld(true);
      if (world.render() !== true || renderer.getContext().isContextLost()) {
        return fail('그래픽 복구 중 다시 그리기에 실패했습니다. 평면지도에서 결과를 계속 볼 수 있습니다.');
      }
      world.contextRecoveryState = 'ready';
      restoredRevision = revision;
      canvas.dispatchEvent(new CustomEvent('world-restored', {detail: {world, revision}}));
      return {ok: true, pending: false};
    } catch (error) {
      world.contextRecoveryError = String(error?.message ?? error);
      return fail('그래픽 복구 중 다시 그리기에 실패했습니다. 평면지도에서 결과를 계속 볼 수 있습니다.');
    }
  };
  const lost = event => {
    if (!current()) return;
    event.preventDefault();
    cancel(); revision++;
    world.contextLost = true;
    world.contextRecoveryState = 'lost';
    world.shadowCache?.invalidate('context-lost');
    canvas.dispatchEvent(new CustomEvent('world-error', {detail: '그래픽 연결이 끊겼습니다. 현재 결과는 보존되며 평면지도에서 계속 볼 수 있습니다.'}));
  };
  const restored = () => {
    if (!current()) return;
    cancel();
    world.contextRecoveryState = 'restoring';
    const expected = revision;
    scheduled = requestAnimationFrame(() => {scheduled = null; if (current() && revision === expected) restore();});
  };
  const controller = {
    restore,
    retry() {
      if (!current()) return {ok: false, pending: false, reason: 'replaced_or_disposed'};
      if (!renderer.getContext().isContextLost()) return restore();
      if (!extension) return {ok: false, pending: false, reason: 'browser_restore_unavailable'};
      try {
        extension.restoreContext();
        world.contextRecoveryState = 'requested';
        return {ok: false, pending: true, reason: 'context_restore_requested'};
      } catch (error) {
        world.contextRecoveryError = String(error?.message ?? error);
        return {ok: false, pending: false, reason: 'browser_restore_unavailable'};
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true; cancel();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      if (owners.get(canvas) === controller) owners.delete(canvas);
    }
  };
  owners.set(canvas, controller);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  return controller;
}
