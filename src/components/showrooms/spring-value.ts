/**
 * Minimal damped harmonic spring value used by the showroom coverflow carousel.
 * Replaces framer-motion's useMotionValue + animate without bundling a 53 KB
 * animation library for a single numeric transform driver.
 */
export interface SpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  velocity?: number;
  restDelta?: number;
  restSpeed?: number;
}

export interface SpringValue {
  get(): number;
  set(next: number): void;
  stop(): void;
  on(event: "change", listener: () => void): () => void;
  springTo(target: number, options?: SpringOptions): void;
}

const FIXED_STEP_SECONDS = 1 / 240;
const MAX_FRAME_SECONDS = 0.064;

export function createSpringValue(initial: number): SpringValue {
  let value = initial;
  let velocity = 0;
  let rafId: number | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const stop = () => {
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    velocity = 0;
  };

  const set = (next: number) => {
    value = next;
    emit();
  };

  const springTo = (target: number, options: SpringOptions = {}) => {
    stop();
    const stiffness = options.stiffness ?? 260;
    const damping = options.damping ?? 32;
    const mass = options.mass ?? 1;
    const restDelta = options.restDelta ?? 0.001;
    const restSpeed = options.restSpeed ?? 0.01;
    velocity = options.velocity ?? 0;

    if (
      typeof requestAnimationFrame !== "function" ||
      (Math.abs(target - value) <= restDelta && Math.abs(velocity) <= restSpeed)
    ) {
      value = target;
      velocity = 0;
      emit();
      return;
    }

    let lastTime: number | null = null;

    const tick = (now: number) => {
      rafId = null;
      const elapsed =
        lastTime === null ? 1 / 60 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
      lastTime = now;

      let remaining = elapsed > 0 ? elapsed : 1 / 60;
      while (remaining > 0) {
        const dt = Math.min(remaining, FIXED_STEP_SECONDS);
        const acceleration = (-stiffness * (value - target) - damping * velocity) / mass;
        velocity += acceleration * dt;
        value += velocity * dt;
        remaining -= dt;
      }

      if (Math.abs(target - value) <= restDelta && Math.abs(velocity) <= restSpeed) {
        value = target;
        velocity = 0;
        emit();
        return;
      }

      emit();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  };

  return {
    get: () => value,
    set,
    stop,
    on(_event, listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    springTo,
  };
}
