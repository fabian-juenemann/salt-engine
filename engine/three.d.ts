export * from 'three';

// @types/three 0.187.0 exposes these as values, but r187's ESM entry does
// not export them. Keep declarations for annotations without promising
// runtime imports. The package check compares the entire namespace.
export type {
  WebGLAttributes, WebGLBindingStates, WebGLBufferRenderer, WebGLCapabilities, WebGLClipping,
  WebGLEnvironments, WebGLExtensions, WebGLGeometries, WebGLIndexedBufferRenderer, WebGLInfo,
  WebGLLights, WebGLObjects, WebGLProgram, WebGLPrograms, WebGLProperties, WebGLRenderList,
  WebGLRenderLists, WebGLShader, WebGLShadowMap, WebGLColorBuffer, WebGLDepthBuffer,
  WebGLState, WebGLStencilBuffer, WebGLTextures, WebGLUniforms, WebXRDepthSensing,
  WebXRManager, DirectionalLightShadow, PointLightShadow, SpotLightShadow, XRGripSpace,
  XRHandSpace, XRJointSpace, XRTargetRaySpace, SRGBToLinear
} from 'three';
