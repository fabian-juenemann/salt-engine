import type { Object3D, Vector3 } from 'three';

export class VRMSpringBoneCollider {
  shape: any;
  constructor(shape: any);
}
export interface VRMSpringBoneColliderGroupSpec {
  colliders: VRMSpringBoneCollider[];
}
export class VRMSpringBoneColliderShapeCapsule {
  constructor(params?: { offset?: Vector3; tail?: Vector3; radius?: number });
}
export class VRMSpringBoneColliderShapeSphere {
  constructor(params?: { offset?: Vector3; radius?: number });
}
export class VRMSpringBoneJoint {
  colliderGroups: VRMSpringBoneColliderGroupSpec[];
  constructor(bone: Object3D, child?: Object3D | null, settings?: Record<string, any>);
  setInitState(): void;
  reset(): void;
  update(delta: number): void;
}
export class VRMSpringBoneManager {
  joints: Set<VRMSpringBoneJoint>;
  addJoint(joint: VRMSpringBoneJoint): void;
  deleteJoint(joint: VRMSpringBoneJoint): void;
  setInitState(): void;
  reset(): void;
  update(delta: number): void;
}

export function makeSpringChain(
  bones: Object3D[],
  options?: {
    stiffness?: number;
    dragForce?: number;
    gravityPower?: number;
    gravityDir?: Vector3 | [number, number, number];
    hitRadius?: number;
    colliders?: VRMSpringBoneColliderGroupSpec[];
  }
): VRMSpringBoneManager;
