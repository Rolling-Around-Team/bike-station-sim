// 아주 작은 상태 저장소. 값이 바뀌면 바뀐 키 목록과 함께 구독자를 부른다.
export function createStore(initial) {
  const state = { ...initial };
  const subscribers = new Set();
  return {
    get: () => state,
    set(patch) {
      const changed = Object.keys(patch).filter(key => state[key] !== patch[key]);
      if (!changed.length) return;
      Object.assign(state, patch);
      for (const fn of [...subscribers]) fn(state, changed);
    },
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}
