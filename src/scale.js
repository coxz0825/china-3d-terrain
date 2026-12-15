/**
 * Horizontal & vertical scale calculations.
 *
 * MapLibre zoom 0 renders the world 512 CSS px wide, but instead of duplicating
 * that formula we project two longitudes symmetrically around the view centre
 * and divide by the projected pixel distance. That stays correct across
 * projection/version changes and at very high zoom.
 */
import {
  formatMetricDistance,
  formatShareRatio,
  haversineMeters,
  niceImperialDistance,
  niceMetricDistance,
} from './utils.js';

const HALF_SAMPLE_DEGREES = 0.25;
const SCALE_BAR_MAX_PX = 146;
const GAUGE_PADDING_PX = 12;

export function measureMapScale(map) {
  const center = map.getCenter();
  const lat = center.lat;
  const west = map.project([center.lng - HALF_SAMPLE_DEGREES, lat]);
  const east = map.project([center.lng + HALF_SAMPLE_DEGREES, lat]);
  const pixels = Math.abs(east.x - west.x);
  if (!Number.isFinite(pixels) || pixels <= 0) return null;
  const meters = haversineMeters(center.lng - HALF_SAMPLE_DEGREES, lat, center.lng + HALF_SAMPLE_DEGREES, lat);
  const metersPerPixel = meters / pixels;
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) return null;
  return { center, metersPerPixel, pixels };
}

/**
 * @param {import('maplibre-gl').Map} map
 * @param {{exaggeration:number}} state
 * @param {Record<string, HTMLElement>} els
 */
export function updateScaleUI(map, state, els) {
  if (!map || !els) return;
  const measurement = measureMapScale(map);
  if (!measurement) return;
  const { center, metersPerPixel } = measurement;
  const exaggeration = Number(state.exaggeration) || 1;

  // Horizontal ground scale bars (metric + imperial). Both use the same
  // meters-per-pixel at the current centre latitude.
  const metric = niceMetricDistance(metersPerPixel * SCALE_BAR_MAX_PX);
  const imperial = niceImperialDistance(metersPerPixel * SCALE_BAR_MAX_PX);
  setBarWidth(els.metricFrame, metric.meters / metersPerPixel);
  setBarWidth(els.imperialFrame, imperial.meters / metersPerPixel);
  if (els.metricLabel) els.metricLabel.textContent = metric.label;
  if (els.imperialLabel) els.imperialLabel.textContent = imperial.label;

  // Nominal 1:N based on 96 CSS dpi (one CSS pixel = 1/96 inch).
  const nominalDenominator = (metersPerPixel * 96) / 0.0254;
  if (els.scaleRatio) els.scaleRatio.textContent = formatShareRatio(nominalDenominator);

  // Vertical scale = horizontal nominal scale ÷ exaggeration.
  const verticalDenominator = nominalDenominator / exaggeration;
  if (els.verticalRatio) els.verticalRatio.textContent = formatShareRatio(verticalDenominator);

  // East-west and north-south span of the current view bounds.
  try {
    const bounds = map.getBounds();
    const ew = haversineMeters(bounds.getWest(), center.lat, bounds.getEast(), center.lat);
    const ns = haversineMeters(center.lng, bounds.getSouth(), center.lng, bounds.getNorth());
    if (els.spanEW) els.spanEW.textContent = formatMetricDistance(ew);
    if (els.spanNS) els.spanNS.textContent = formatMetricDistance(ns);
  } catch {
    // Bounds are momentarily invalid while the style is loading.
  }

  // Vertical ruler: how many real metres fit in the current on-screen gauge.
  const gaugeInner = els.verticalInner || els.verticalBar?.closest('.vg-inner');
  const maxGaugePx = Math.max(64, (gaugeInner?.clientHeight || 136) - GAUGE_PADDING_PX);
  const displayedMetersPerPixel = metersPerPixel / exaggeration;
  const verticalNice = niceMetricDistance(displayedMetersPerPixel * maxGaugePx);
  const heightPx = Math.min(maxGaugePx, verticalNice.meters / displayedMetersPerPixel);
  if (els.verticalBar) els.verticalBar.style.height = `${heightPx.toFixed(1)}px`;
  if (els.verticalTicks) {
    const midLabel = formatMetricDistance(verticalNice.meters / 2);
    els.verticalTicks.innerHTML = [
      `<span class="vg-tick" style="bottom:0"><span>0</span></span>`,
      `<span class="vg-tick" style="bottom:${(heightPx / 2).toFixed(1)}px"><span>${midLabel}</span></span>`,
      `<span class="vg-tick is-top" style="bottom:${heightPx.toFixed(1)}px"><span>${verticalNice.label}</span></span>`,
    ].join('');
  }
  if (els.verticalGauge) {
    els.verticalGauge.setAttribute(
      'aria-label',
      `垂直标尺：从 0 到 ${verticalNice.label}，当前高程拉伸 ${exaggeration} 倍`,
    );
  }
}

function setBarWidth(el, pixels) {
  if (!el) return;
  const width = Math.max(36, pixels);
  el.style.width = `${width.toFixed(1)}px`;
}
