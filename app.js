const fileInput = document.querySelector("#fileInput");
const downloadBtn = document.querySelector("#downloadBtn");
const resetBtn = document.querySelector("#resetBtn");
const applyBtn = document.querySelector("#applyBtn");
const originalBtn = document.querySelector("#originalBtn");
const sampleBtn = document.querySelector("#sampleBtn");
const zoomOutBtn = document.querySelector("#zoomOutBtn");
const zoomOriginalBtn = document.querySelector("#zoomOriginalBtn");
const zoomInBtn = document.querySelector("#zoomInBtn");
const colorSwatch = document.querySelector("#colorSwatch");
const dropZone = document.querySelector("#dropZone");
const emptyState = document.querySelector("#emptyState");
const processingState = document.querySelector("#processingState");
const canvas = document.querySelector("#canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const sliders = {
  tolerance: document.querySelector("#tolerance"),
  feather: document.querySelector("#feather"),
  cleanup: document.querySelector("#cleanup"),
  edgeBlend: document.querySelector("#edgeBlend"),
};

const outputs = {
  tolerance: document.querySelector("#toleranceValue"),
  feather: document.querySelector("#featherValue"),
  cleanup: document.querySelector("#cleanupValue"),
  edgeBlend: document.querySelector("#edgeBlendValue"),
};

let originalImage = null;
let originalData = null;
let currentData = null;
let selectedColor = [255, 255, 255];
let mode = "sample";
let sampling = true;
let zoomLevel = 1;
let isProcessing = false;
let showingOriginal = false;
let pendingApplyTimer = null;
let pendingUndoSnapshot = null;
let renderedControlState = null;
const undoStack = [];

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;
const MAX_UNDO = 24;

function setEnabled(enabled) {
  downloadBtn.disabled = !enabled;
  resetBtn.disabled = !enabled || undoStack.length === 0 || isProcessing;
  applyBtn.disabled = !enabled;
  originalBtn.disabled = !enabled;
  sampleBtn.disabled = !enabled;
  zoomOutBtn.disabled = !enabled;
  zoomOriginalBtn.disabled = !enabled;
  zoomInBtn.disabled = !enabled;
}

function updateControls() {
  const enabled = Boolean(originalData);
  setEnabled(enabled);
  if (enabled && isProcessing) {
    downloadBtn.disabled = true;
    applyBtn.disabled = true;
    originalBtn.disabled = true;
    sampleBtn.disabled = true;
  }
}

function setProcessing(active) {
  isProcessing = active;
  processingState.hidden = !active;
  updateControls();
}

function syncOutputs() {
  Object.entries(sliders).forEach(([key, input]) => {
    outputs[key].textContent = input.value;
  });
}

function setSwatch(color) {
  selectedColor = color;
  colorSwatch.style.background = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
}

function getControlState() {
  return {
    selectedColor: [...selectedColor],
    mode,
    sliders: Object.fromEntries(
      Object.entries(sliders).map(([key, input]) => [key, input.value]),
    ),
  };
}

function restoreControlState(state) {
  selectedColor = [...state.selectedColor];
  setSwatch(selectedColor);
  mode = state.mode;

  Object.entries(state.sliders).forEach(([key, value]) => {
    sliders[key].value = value;
  });

  document.querySelectorAll("[data-mode]").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === mode);
  });
  syncOutputs();
}

function cloneImageData(imageData) {
  return new ImageData(
    new Uint8ClampedArray(imageData.data),
    imageData.width,
    imageData.height,
  );
}

function captureUndoSnapshot() {
  if (!currentData) return null;
  return {
    imageData: cloneImageData(currentData),
    controlState: renderedControlState || getControlState(),
    showingOriginal,
  };
}

function pushUndoSnapshot(snapshot) {
  if (!snapshot) return;
  undoStack.push(snapshot);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  updateControls();
}

function clampZoom(value) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
}

function applyZoom() {
  if (!canvas.width || !canvas.height) return;
  const width = Math.max(1, Math.round(canvas.width * zoomLevel));
  const height = Math.max(1, Math.round(canvas.height * zoomLevel));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
}

function changeZoom(nextZoom) {
  if (!originalData) return;
  zoomLevel = clampZoom(nextZoom);
  applyZoom();
}

function fitCanvas(width, height) {
  canvas.width = width;
  canvas.height = height;
  canvas.style.aspectRatio = `${width} / ${height}`;
  zoomLevel = 1;
  applyZoom();
}

async function loadFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();

  fitCanvas(img.naturalWidth, img.naturalHeight);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);

  originalImage = img;
  originalData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  currentData = cloneImageData(originalData);
  undoStack.length = 0;
  pendingUndoSnapshot = null;
  showingOriginal = false;
  renderedControlState = getControlState();

  const cornerColor = sampleCornerColor(originalData);
  setSwatch(cornerColor);
  emptyState.hidden = true;
  updateControls();
  requestApplyRemoval({ saveHistory: false });
  URL.revokeObjectURL(img.src);
}

function sampleCornerColor(imageData) {
  const { width, height, data } = imageData;
  const points = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const total = points.reduce(
    (sum, [x, y]) => {
      const i = (y * width + x) * 4;
      sum[0] += data[i];
      sum[1] += data[i + 1];
      sum[2] += data[i + 2];
      return sum;
    },
    [0, 0, 0],
  );
  return total.map((value) => Math.round(value / points.length));
}

function colorDistance(data, index, color) {
  const dr = data[index] - color[0];
  const dg = data[index + 1] - color[1];
  const db = data[index + 2] - color[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function buildColorDistances(imageData) {
  const { data, width, height } = imageData;
  const distances = new Float32Array(width * height);

  for (let p = 0, i = 0; p < distances.length; p += 1, i += 4) {
    distances[p] = colorDistance(data, i, selectedColor);
  }

  return distances;
}

function traceExteriorRegion(distances, width, height, limit) {
  const exterior = new Uint8Array(width * height);
  const queue = [];

  function push(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (exterior[p] || distances[p] > limit) return;
    exterior[p] = 1;
    queue.push(p);
  }

  for (let x = 0; x < width; x += 1) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    push(0, y);
    push(width - 1, y);
  }

  for (let q = 0; q < queue.length; q += 1) {
    const p = queue[q];
    const x = p % width;
    const y = Math.floor(p / width);
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }

  return exterior;
}

function buildSampleMask(imageData, tolerance, feather) {
  const { width, height } = imageData;
  const alpha = new Uint8ClampedArray(width * height);
  const fadeEnd = tolerance + feather;
  const distances = buildColorDistances(imageData);
  const exterior = traceExteriorRegion(distances, width, height, fadeEnd);

  for (let p = 0; p < alpha.length; p += 1) {
    const distance = distances[p];
    if (distance <= tolerance) {
      alpha[p] = 0;
    } else if (feather > 0 && exterior[p] && distance < fadeEnd) {
      alpha[p] = Math.round(((distance - tolerance) / feather) * 255);
    } else {
      alpha[p] = 255;
    }
  }

  return { alpha, exterior };
}

function buildEdgeMask(imageData, tolerance, feather) {
  const { width, height } = imageData;
  const visible = new Uint8ClampedArray(width * height);
  visible.fill(255);
  const distances = buildColorDistances(imageData);
  const exterior = traceExteriorRegion(distances, width, height, tolerance + feather);

  for (let p = 0; p < exterior.length; p += 1) {
    if (!exterior[p]) continue;
    const distance = distances[p];
    visible[p] =
      feather > 0 && distance > tolerance
        ? Math.round(((distance - tolerance) / feather) * 255)
        : 0;
  }

  return { alpha: visible, exterior };
}

function cleanupMask(alpha, width, height, passes) {
  if (passes <= 0) return alpha;
  let source = alpha;
  let target = new Uint8ClampedArray(alpha.length);

  for (let pass = 0; pass < passes; pass += 1) {
    target.set(source);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const p = y * width + x;
        let transparent = 0;
        let solid = 0;
        for (let yy = -1; yy <= 1; yy += 1) {
          for (let xx = -1; xx <= 1; xx += 1) {
            const value = source[p + yy * width + xx];
            if (value < 36) transparent += 1;
            if (value > 219) solid += 1;
          }
        }
        if (transparent >= 7) target[p] = Math.min(target[p], 24);
        if (solid >= 7) target[p] = Math.max(target[p], 255);
      }
    }
    [source, target] = [target, source];
  }

  return source;
}

function smoothEdgeAlpha(alpha, width, height, radius) {
  if (radius <= 0) return alpha;
  const output = new Uint8ClampedArray(alpha);
  const strength = Math.min(0.78, 0.32 + radius * 0.06);

  for (let y = 0; y < height; y += 1) {
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      let minAlpha = 255;
      let maxAlpha = 0;
      let total = 0;
      let weight = 0;

      for (let yy = yMin; yy <= yMax; yy += 1) {
        for (let xx = Math.max(0, x - radius); xx <= Math.min(width - 1, x + radius); xx += 1) {
          const distance = Math.hypot(xx - x, yy - y);
          if (distance > radius) continue;
          const neighborIndex = yy * width + xx;
          const neighbor = alpha[neighborIndex];
          const sampleWeight = radius + 1 - distance;
          minAlpha = Math.min(minAlpha, neighbor);
          maxAlpha = Math.max(maxAlpha, neighbor);
          total += neighbor * sampleWeight;
          weight += sampleWeight;
        }
      }

      if (minAlpha < 64 && maxAlpha > 191 && weight > 0) {
        const average = total / weight;
        output[p] = Math.round(alpha[p] * (1 - strength) + average * strength);
      }
    }
  }

  return output;
}

function repairEdgeColors(source, alpha, width, height, radius) {
  if (radius <= 0) return;
  const original = new Uint8ClampedArray(source);
  const strength = Math.min(0.92, 0.45 + radius * 0.06);

  for (let y = 0; y < height; y += 1) {
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const pixelAlpha = alpha[p];
      if (pixelAlpha > 252) continue;

      let r = 0;
      let g = 0;
      let b = 0;
      let weight = 0;

      for (let yy = yMin; yy <= yMax; yy += 1) {
        for (let xx = Math.max(0, x - radius); xx <= Math.min(width - 1, x + radius); xx += 1) {
          const neighbor = yy * width + xx;
          if (alpha[neighbor] < 220) continue;
          const distance = Math.hypot(xx - x, yy - y);
          if (distance > radius) continue;
          const sampleWeight = radius + 1 - distance;
          const i = neighbor * 4;
          r += original[i] * sampleWeight;
          g += original[i + 1] * sampleWeight;
          b += original[i + 2] * sampleWeight;
          weight += sampleWeight;
        }
      }

      if (weight === 0) continue;

      const i = p * 4;
      const neighborColor = [r / weight, g / weight, b / weight];
      const a = Math.max(0.08, pixelAlpha / 255);
      const unmatted = [
        (original[i] - selectedColor[0] * (1 - a)) / a,
        (original[i + 1] - selectedColor[1] * (1 - a)) / a,
        (original[i + 2] - selectedColor[2] * (1 - a)) / a,
      ];

      for (let channel = 0; channel < 3; channel += 1) {
        const corrected = pixelAlpha === 0 ? neighborColor[channel] : unmatted[channel];
        const target = corrected * 0.65 + neighborColor[channel] * 0.35;
        source[i + channel] = Math.max(
          0,
          Math.min(255, original[i + channel] * (1 - strength) + target * strength),
        );
      }
    }
  }
}

function applyRemovalCore() {
  if (!originalData) return;
  syncOutputs();
  const tolerance = Number(sliders.tolerance.value);
  const feather = Number(sliders.feather.value);
  const cleanup = Number(sliders.cleanup.value);
  const edgeBlend = Number(sliders.edgeBlend.value);
  const source = new Uint8ClampedArray(originalData.data);
  const mask =
    mode === "edge"
      ? buildEdgeMask(originalData, tolerance, feather)
      : buildSampleMask(originalData, tolerance, feather);
  let alpha = mask.alpha;
  const exterior = mask.exterior;

  alpha = cleanupMask(alpha, originalData.width, originalData.height, cleanup);
  alpha = smoothEdgeAlpha(alpha, originalData.width, originalData.height, edgeBlend, exterior);
  repairEdgeColors(source, alpha, originalData.width, originalData.height, edgeBlend, exterior);

  for (let p = 0, i = 0; p < alpha.length; p += 1, i += 4) {
    source[i + 3] = Math.min(source[i + 3], alpha[p]);
  }

  currentData = new ImageData(source, originalData.width, originalData.height);
  ctx.putImageData(currentData, 0, 0);
  showingOriginal = false;
  renderedControlState = getControlState();
}

function requestApplyRemoval({ saveHistory = true } = {}) {
  if (!originalData) return;
  if (saveHistory && !pendingUndoSnapshot) {
    pendingUndoSnapshot = captureUndoSnapshot();
  }

  window.clearTimeout(pendingApplyTimer);
  setProcessing(true);
  pendingApplyTimer = window.setTimeout(() => {
    pushUndoSnapshot(pendingUndoSnapshot);
    pendingUndoSnapshot = null;
    applyRemovalCore();
    setProcessing(false);
  }, 40);
}

function undoLastAction() {
  const snapshot = undoStack.pop();
  if (!snapshot) {
    updateControls();
    return;
  }

  window.clearTimeout(pendingApplyTimer);
  pendingUndoSnapshot = null;
  setProcessing(false);
  restoreControlState(snapshot.controlState);
  currentData = cloneImageData(snapshot.imageData);
  showingOriginal = snapshot.showingOriginal;
  renderedControlState = snapshot.controlState;
  ctx.putImageData(currentData, 0, 0);
  updateControls();
}

function showOriginalImage() {
  if (!originalData) return;
  pushUndoSnapshot(captureUndoSnapshot());
  window.clearTimeout(pendingApplyTimer);
  pendingUndoSnapshot = null;
  currentData = cloneImageData(originalData);
  showingOriginal = true;
  renderedControlState = getControlState();
  ctx.putImageData(currentData, 0, 0);
  updateControls();
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((event.clientX - rect.left) / rect.width) * canvas.width);
  const y = Math.floor(((event.clientY - rect.top) / rect.height) * canvas.height);
  return [Math.max(0, Math.min(canvas.width - 1, x)), Math.max(0, Math.min(canvas.height - 1, y))];
}

function sampleAt(event) {
  if (!originalData || !sampling) return;
  const [x, y] = canvasPoint(event);
  const i = (y * originalData.width + x) * 4;
  if (!pendingUndoSnapshot) pendingUndoSnapshot = captureUndoSnapshot();
  setSwatch([
    originalData.data[i],
    originalData.data[i + 1],
    originalData.data[i + 2],
  ]);
  requestApplyRemoval({ saveHistory: false });
}

fileInput.addEventListener("change", (event) => {
  loadFile(event.target.files[0]);
});

downloadBtn.addEventListener("click", () => {
  if (!currentData) return;
  downloadBtn.disabled = true;
  downloadBtn.textContent = "準備下載...";

  canvas.toBlob((blob) => {
    if (!blob) {
      updateControls();
      downloadBtn.textContent = "下載 PNG";
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = `removed-background-${Date.now()}.png`;
    link.href = url;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      downloadBtn.textContent = "下載 PNG";
      updateControls();
    }, 250);
  }, "image/png");
});

resetBtn.addEventListener("click", undoLastAction);
applyBtn.addEventListener("click", () => requestApplyRemoval());
originalBtn.addEventListener("click", showOriginalImage);
zoomOutBtn.addEventListener("click", () => changeZoom(zoomLevel - ZOOM_STEP));
zoomOriginalBtn.addEventListener("click", () => changeZoom(1));
zoomInBtn.addEventListener("click", () => changeZoom(zoomLevel + ZOOM_STEP));
sampleBtn.addEventListener("click", () => {
  sampling = true;
  canvas.focus();
});
canvas.addEventListener("click", sampleAt);

Object.values(sliders).forEach((slider) => {
  slider.addEventListener("input", () => requestApplyRemoval());
});

document.querySelectorAll("[data-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-mode]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    mode = button.dataset.mode;
    requestApplyRemoval();
  });
});

document.querySelectorAll("[data-preview]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-preview]").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    dropZone.classList.toggle("white", button.dataset.preview === "white");
    dropZone.classList.toggle("black", button.dataset.preview === "black");
  });
});

["dragenter", "dragover"].forEach((name) => {
  dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragover");
  });
});

["dragleave", "drop"].forEach((name) => {
  dropZone.addEventListener(name, (event) => {
    event.preventDefault();
    dropZone.classList.remove("dragover");
  });
});

dropZone.addEventListener("drop", (event) => {
  loadFile(event.dataTransfer.files[0]);
});

syncOutputs();
setSwatch(selectedColor);
setEnabled(false);
