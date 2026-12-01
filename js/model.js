// Tiny dense neural network trained with TensorFlow.js (global `tf`).
// Exported as plain JSON weights so Raspberry Pi only needs numpy.
/* global tf */

export const MODEL_FORMAT = 'science-odyssey-dense-v1';
const HIDDEN = [64, 32];

export function buildModel(inputDim, numClasses) {
  const model = tf.sequential();
  model.add(tf.layers.dense({ inputShape: [inputDim], units: HIDDEN[0], activation: 'relu' }));
  model.add(tf.layers.dropout({ rate: 0.2 }));
  model.add(tf.layers.dense({ units: HIDDEN[1], activation: 'relu' }));
  model.add(tf.layers.dense({ units: numClasses, activation: 'softmax' }));
  model.compile({ optimizer: tf.train.adam(0.005), loss: 'categoricalCrossentropy', metrics: ['accuracy'] });
  return model;
}

// classes: [{samples: number[][]}, ...]
export async function trainModel(classes, inputDim, { epochs = 60, onEpoch } = {}) {
  const xs = [], ys = [];
  classes.forEach((c, ci) => c.samples.forEach((s) => { xs.push(s); ys.push(ci); }));
  const model = buildModel(inputDim, classes.length);
  const X = tf.tensor2d(xs, [xs.length, inputDim]);
  const Y = tf.oneHot(tf.tensor1d(ys, 'int32'), classes.length);
  let last = { acc: 0, loss: 0 };
  await model.fit(X, Y, {
    epochs,
    batchSize: Math.min(32, Math.max(8, Math.floor(xs.length / 8))),
    shuffle: true,
    callbacks: {
      onEpochEnd: async (epoch, logs) => {
        last = { acc: logs.acc ?? logs.accuracy, loss: logs.loss };
        if (onEpoch) await onEpoch(epoch + 1, epochs, last);
        await tf.nextFrame();
      },
    },
  });
  X.dispose(); Y.dispose();
  return { model, ...last, samples: xs.length };
}

// Portable JSON: kernel is [inputs][outputs], output = activation(x · kernel + bias).
export function exportWeights(model, { mode, labels, inputDim }) {
  const layers = [];
  for (const layer of model.layers) {
    if (layer.getClassName() !== 'Dense') continue; // dropout is a no-op at inference
    const [k, b] = layer.getWeights();
    layers.push({
      type: 'dense',
      activation: layer.getConfig().activation,
      kernel: k.arraySync(),
      bias: b.arraySync(),
    });
  }
  return { format: MODEL_FORMAT, mode, input_dim: inputDim, labels, layers };
}

export function importWeights(json) {
  const model = tf.sequential();
  json.layers.forEach((l, i) => {
    const cfg = { units: l.bias.length, activation: l.activation };
    if (i === 0) cfg.inputShape = [json.input_dim];
    model.add(tf.layers.dense(cfg));
  });
  model.layers.forEach((layer, i) => {
    const l = json.layers[i];
    layer.setWeights([tf.tensor2d(l.kernel), tf.tensor1d(l.bias)]);
  });
  return model;
}

export function predict(model, features) {
  return tf.tidy(() => Array.from(model.predict(tf.tensor2d([features])).dataSync()));
}
