import type { PlayerInputIntent } from '../config/types';

export interface ActionCallbacks {
  onRestart?: () => void;
  onPauseToggle?: () => void;
  onMuteToggle?: () => void;
  onAnyGesture?: () => void;
}

export class InputController {
  private readonly keys = new Set<string>();
  private touchLeft = false;
  private touchRight = false;
  private touchBrake = false;
  private touchDrift = false;
  private touchAbility = false;
  private touchMode = false;
  private callbacks: ActionCallbacks = {};

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerdown', this.handleGesture, { passive: true });
  }

  setCallbacks(callbacks: ActionCallbacks): void {
    this.callbacks = callbacks;
  }

  setTouchState(patch: Partial<{
    left: boolean;
    right: boolean;
    brake: boolean;
    drift: boolean;
    ability: boolean;
    active: boolean;
  }>): void {
    if (patch.left !== undefined) this.touchLeft = patch.left;
    if (patch.right !== undefined) this.touchRight = patch.right;
    if (patch.brake !== undefined) this.touchBrake = patch.brake;
    if (patch.drift !== undefined) this.touchDrift = patch.drift;
    if (patch.ability !== undefined) this.touchAbility = patch.ability;
    if (patch.active !== undefined) this.touchMode = patch.active;
  }

  getIntent(): PlayerInputIntent {
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchBrake;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchLeft;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchRight;
    const drift =
      this.keys.has('Space') ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.touchDrift;
    const ability = this.keys.has('KeyE') || this.keys.has('KeyF') || this.touchAbility;

    const autoTouchThrottle = this.touchMode && !down;
    const steer = (right ? 1 : 0) - (left ? 1 : 0);

    return {
      throttle: up || autoTouchThrottle ? 1 : 0,
      brake: down ? 1 : 0,
      steer,
      drift,
      ability,
    };
  }

  clear(): void {
    this.keys.clear();
    this.touchLeft = false;
    this.touchRight = false;
    this.touchBrake = false;
    this.touchDrift = false;
    this.touchAbility = false;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointerdown', this.handleGesture);
  }

  private readonly handleGesture = () => {
    this.callbacks.onAnyGesture?.();
  };

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    this.callbacks.onAnyGesture?.();
    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
    if (!e.repeat) {
      if (e.code === 'KeyR') this.callbacks.onRestart?.();
      if (e.code === 'KeyP' || e.code === 'Escape') this.callbacks.onPauseToggle?.();
      if (e.code === 'KeyM') this.callbacks.onMuteToggle?.();
    }
    this.keys.add(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = () => {
    this.keys.clear();
  };
}
