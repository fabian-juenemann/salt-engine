import { createPortableStage } from 'saltkit-webgl';
import { connectControls, fitCamera, shapeGame } from './quickstart-shapes.js';

const canvas = document.querySelector('canvas');
const measure = new URLSearchParams(location.search).has('measure');
export const { stage, backend } = createPortableStage({
  canvas, adaptive: false, qualityBias: .75, measure
});
stage.onResize = () => {
  fitCamera(stage.camera, canvas);
  if (stage.paused) stage.draw();
};
stage.onResize();

export const game = stage.own(shapeGame(root => {
  stage.scene = root;
  stage.draw();
}));
const controls = stage.own(await connectControls(game, flag => stage.pause(flag), () => stage.dispose()));
stage.onContext = controls.context;
stage.start(dt => game.update(dt));
