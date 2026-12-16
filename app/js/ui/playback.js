// 재생 시계. 화면 갱신 속도와 무관하게 실제 경과 시간을 따라 흐른다(배속 60 = 1초에 1분).
// 탭이 가려지거나 프레임이 오래 끊기면 그 구간은 건너뛰지 않고 멈춘 것으로 본다.
export const SPEEDS = [
  { value: 1, label: '1배 (실제 속도)' },
  { value: 10, label: '10배' },
  { value: 20, label: '20배' },
  { value: 30, label: '30배' },
  { value: 60, label: '60배 (1초 = 1분)' },
  { value: 300, label: '300배 (1초 = 5분)' },
  { value: 900, label: '900배 (1초 = 15분)' },
];
export const DEFAULT_SPEED = 20;

export function createPlayback({ start = 480, speed = 300, range = () => ({ first: 0, last: 1440 }), onTick }) {
  let time = start, playing = false, last = null, raf = 0, rate = speed;

  function frame(now) {
    if (!playing) return;
    if (!document.hidden && last !== null) {
      const elapsed = Math.min(now - last, 200);          // 끊김이 길면 최대 0.2초만 반영
      time += elapsed * rate / 60000;
      const end = Math.min(1439, range().last + 10);
      if (time >= end) { time = end; playing = false; }
    }
    last = now;
    onTick?.(time, playing);
    if (playing) raf = requestAnimationFrame(frame);
  }

  return {
    get time() { return time; },
    get playing() { return playing; },
    get speed() { return rate; },
    setSpeed(value) { rate = Number(value) || rate; },
    setTime(value) { time = Math.max(0, Math.min(1439, Number(value))); last = null; onTick?.(time, playing); },
    play() {
      if (playing) return;
      if (time >= Math.min(1439, range().last + 10)) time = Math.max(0, range().first - 10);   // 끝에서 누르면 처음부터
      playing = true; last = null;
      raf = requestAnimationFrame(frame);
    },
    pause() { playing = false; cancelAnimationFrame(raf); onTick?.(time, playing); },
    toggle() { if (playing) this.pause(); else this.play(); },
  };
}
