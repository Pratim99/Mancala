/**
 * The 3D board's camera: a perspective camera on OrbitControls that frames
 * the whole board for any canvas shape, with two preset views (a tilted
 * "table" view and a straight-down "top" view that reads like the flat
 * board) and smooth Motion-driven moves between them.
 *
 * Players can drag to tilt and turn the board with a mouse or pen. On touch
 * screens dragging is left to page scrolling and the preset button is used
 * instead, so the board never traps a finger that meant to scroll.
 */
import { MOUSE, PerspectiveCamera, Spherical, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EASE, tween } from '../motion';
import { BOARD_HALF } from './layout';

/** The two preset camera views. */
export type ViewPreset = 'tilt' | 'top';

/** Vertical field of view in degrees; narrow, so the board looks like an object, not a fisheye. */
const FOV = 30;

/** Polar angle (from straight down) of each preset, in radians. */
const PRESET_POLAR: Record<ViewPreset, number> = { tilt: (36 * Math.PI) / 180, top: 0.0001 };

/** Steepest tilt a player may drag to, in radians from vertical. */
const MAX_POLAR = (62 * Math.PI) / 180;

/** Owns the camera and controls; reports every camera change through `onChange`. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  readonly controls: OrbitControls;
  private preset: ViewPreset = 'tilt';
  private aspect = 1;
  private moving = false;

  /** Creates the camera looking at the board from the tilted preset. */
  constructor(dom: HTMLElement, private readonly onChange: () => void) {
    this.controls = new OrbitControls(this.camera, dom);
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = MAX_POLAR;
    this.controls.rotateSpeed = 0.6;
    this.controls.zoomSpeed = 0.6;
    // Left button rotates; right button does nothing (no panning on a board).
    this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: null };
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (coarse) {
      this.controls.enableRotate = false;
      this.controls.enableZoom = false;
      dom.style.touchAction = 'manipulation';
    }
    this.controls.addEventListener('change', () => this.onChange());
    this.applyPreset('tilt');
  }

  /** The preset last selected (dragging the camera does not change it). */
  get view(): ViewPreset {
    return this.preset;
  }

  /**
   * Camera distance that fits the whole board for the current canvas aspect
   * and preset. The tilted view stands further back because perspective
   * makes the near edge of the board look larger.
   */
  private fitDistance(preset: ViewPreset = this.preset): number {
    const halfFov = ((FOV / 2) * Math.PI) / 180;
    const margin = preset === 'top' ? 1.05 : 1.2;
    return (BOARD_HALF * margin) / (Math.tan(halfFov) * Math.min(1, this.aspect));
  }

  /** Updates the projection for a new canvas size and keeps the board framed. */
  resize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    const fit = this.fitDistance();
    this.controls.minDistance = fit * 0.55;
    this.controls.maxDistance = fit * 1.5;
    if (this.moving) return;
    const s = this.currentSpherical();
    // Re-frame at the fitted distance, keeping the player's current tilt and turn.
    this.place(s.phi, s.theta, fit);
  }

  /** Jumps straight to a preset without animating. */
  applyPreset(preset: ViewPreset): void {
    this.preset = preset;
    this.place(PRESET_POLAR[preset], 0, this.fitDistance());
  }

  /** Glides from wherever the camera is to `preset`, rendering each frame. */
  async moveTo(preset: ViewPreset): Promise<void> {
    this.preset = preset;
    const from = this.currentSpherical();
    const to = { phi: PRESET_POLAR[preset], theta: 0, radius: this.fitDistance() };
    // Take the short way round when the board has been turned.
    let dTheta = to.theta - from.theta;
    if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    this.moving = true;
    await tween(650, EASE.inOut, (t) => {
      this.place(from.phi + (to.phi - from.phi) * t, from.theta + dTheta * t, from.radius + (to.radius - from.radius) * t);
    });
    this.moving = false;
  }

  /** The camera position relative to the target, as spherical coordinates. */
  private currentSpherical(): Spherical {
    return new Spherical().setFromVector3(new Vector3().subVectors(this.camera.position, this.controls.target));
  }

  /** Places the camera at the given polar angle, azimuth and distance from the board centre. */
  private place(phi: number, theta: number, radius: number): void {
    const offset = new Vector3().setFromSpherical(new Spherical(radius, phi, theta));
    this.controls.target.set(0, 0, 0);
    this.camera.position.copy(offset);
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
    this.onChange();
  }

  /** Detaches the controls' event listeners. */
  dispose(): void {
    this.controls.dispose();
  }
}
