import type { Camera, Object3D } from 'three';

export class World {
  constructor(options?: { fps?: number; stepsPerFrame?: number; gravity?: number });
  add(body: any): void;
  remove(body: any): void;
  fixedUpdate(): void;
}
export class StaticBody {
  constructor(mesh: Object3D);
}
export class KinematicBody {
  constructor(mesh: Object3D);
}
export class ClimbableBody {
  constructor(mesh: Object3D);
}
export class CharacterController {
  constructor(object3d: Object3D, radius: number);
  update(delta: number): void;
}
export class ThirdPersonCameraControls {
  constructor(camera: Camera, target: Object3D, domElement: HTMLElement);
  update(delta: number): void;
}
export class CameraControls {
  static install(libs: { THREE: any }): void;
  constructor(camera: Camera, domElement?: HTMLElement);
  update(delta: number): boolean;
  setLookAt(px: number, py: number, pz: number, tx: number, ty: number, tz: number, enableTransition?: boolean): Promise<void>;
  dispose(): void;
}
export function installCameraControls(threeNamespace?: any): typeof CameraControls;
