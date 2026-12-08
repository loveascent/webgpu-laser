// Ein WebGPU-Gerät für die ganze Karte. Jede VFX-Instanz bekommt eine verfolgte Sicht darauf (lib/kern/gpu.js: gpuAusGeraet):
// alles, was sie anlegt, wird beim Entfernen freigegeben. Limits wie im Rauch/Feuer-Testraum (PyroLiquid raum.js).
export async function geraetStarten(canvas) {
  if (!navigator.gpu) throw new Error('Dieser Browser hat kein WebGPU.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('Kein WebGPU-Adapter.');
  const L = adapter.limits;
  const features = ['float32-filterable', 'timestamp-query', 'rg11b10ufloat-renderable', 'bgra8unorm-storage'].filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredFeatures: features, requiredLimits: {
    maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxBufferSize: L.maxBufferSize,
    maxStorageBuffersPerShaderStage: L.maxStorageBuffersPerShaderStage,
    maxStorageTexturesPerShaderStage: Math.min(8, L.maxStorageTexturesPerShaderStage),
    maxComputeInvocationsPerWorkgroup: Math.min(512, L.maxComputeInvocationsPerWorkgroup),
    maxComputeWorkgroupStorageSize: L.maxComputeWorkgroupStorageSize, maxTextureDimension3D: L.maxTextureDimension3D,
    maxColorAttachmentBytesPerSample: L.maxColorAttachmentBytesPerSample } });
  const info = adapter.info ?? {};
  const name = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unbekannte GPU';
  const format = navigator.gpu.getPreferredCanvasFormat();
  const ctx = canvas.getContext('webgpu');
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const fehler = [];
  device.addEventListener('uncapturederror', (e) => { if (fehler.length < 20) fehler.push(e.error.message.split('\n').slice(0, 3).join(' | ')); console.error(e.error.message); });
  device.lost.then((i) => fehler.push('GPU-Gerät verloren: ' + i.message));
  // Zähler aller Übergaben an die GPU: Beleg, dass ohne laufende Effekte und bei ruhender Kamera nichts gerechnet wird
  const zaehler = { uebergaben: 0 };
  const submit = device.queue.submit.bind(device.queue);
  device.queue.submit = (liste) => { zaehler.uebergaben++; return submit(liste); };
  return { adapter, device, format, ctx, name, fehler, zaehler, zeitstempel: features.includes('timestamp-query') };
}
