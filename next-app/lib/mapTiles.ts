/** The one tile layer every Leaflet map uses. */
export const TILES = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
} as const;

/** The pin's markup, shared by every map that draws one (Leaflet `divIcon`). */
export const PIN_ICON_HTML =
  '<div style="width:20px;height:20px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--primary);border:2px solid var(--surface);box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>';
