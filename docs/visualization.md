# Visualization

The default UI is dark-first with a compact navigation rail, UTC market controls, observed snapshot metrics, bid/ask colors and a Canvas heatmap. The heatmap renders observed price-level quote notionals and a midpoint overlay; it does not interpolate missing times. SVG provides the depth-curve and midpoint line. Tooltips and market selection are keyboard visible, and smaller screens switch to stacked panels and a navigation drawer.

The heatmap currently loads at most 1,500 snapshots per date window, and the API hard-caps requests at 5,000. The UI's zoom control changes rendered density; full viewport-aware tile requests, date brushing, screenshot export and WebGL are future performance work.
