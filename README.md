# Transit Compass / 出行地圖

Plan public-transport journeys, check bus routes and browse transport maps.

規劃公共交通行程、查看巴士路線及瀏覽交通地圖。

## Try it

- [Open Transit Compass](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/)
- [Hong Kong bus routes](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/routes)
- [Full-day timetables](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/timetables)
- [Macau planner](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/macau)
- [World map](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/world)
- [Asia map](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/asia)
- [Japan map](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/japan)
- [Taiwan map](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/taiwan)
- [Data coverage and sources](https://kmb-monthly-pass-mapper.tableisnottable.workers.dev/coverage)

The world and country pages let you explore mapped roads and transport features. Public-transit journey planning depends on the data available for each region. Hong Kong and Macau have the most complete transport features.

世界及各地區地圖可瀏覽已繪製的道路和交通設施。公共交通規劃功能視乎各地資料，目前香港和澳門的交通資料最完整。

## What you can do

- Plan journeys with buses, rail, ferries and other supported transport.
- Compare routes, journey times, walking, transfers and fares.
- Choose a fare profile and adjust transport, company, road and journey-time preferences.
- Search Hong Kong bus routes by number, inspect stops and see each listed trip's destination.
- View published timetables and current operator arrival predictions where feeds are available.
- Browse road and transport features on world, Asia, Japan and Taiwan maps.
- Install the website on a phone or tablet using its browser's Add to Home Screen or Install option.

## Understanding the information

Live arrival predictions, published schedules and calculated estimates are different kinds of information. The app labels schedule-based results so they are not mistaken for live observations.

Hong Kong public feeds provide bus arrival predictions, but do not provide public GPS coordinates for every bus. The Hong Kong route map therefore does not invent moving bus locations from the timetable. Macau vehicle markers are shown when the public feed supplies vehicle locations.

Coverage, fares and update times vary by operator and region. Check the linked operator or government source for service changes and final fare details. A missing live prediction does not by itself mean a service is cancelled.

即時到站預測、已公布時間表及推算結果屬於不同資料。介面會標示時間表推算，避免誤當即時紀錄。香港公開資料提供巴士到站預測，但沒有提供所有巴士的 GPS 座標，因此香港路線地圖不會用時間表捏造巴士位置。澳門公開資料有提供車輛位置時，地圖才會顯示車輛標記。

## Use on a phone

Open the website in Safari on iPhone or iPad, or Chrome on Android. Use the browser's Share or menu button and choose Add to Home Screen or Install app. Transit Compass is an installable web app, not a native App Store or Play Store application.

## Data and maps

The app uses public transport data and OpenStreetMap. Transport sources include Hong Kong Transport Department datasets and public operator feeds, Macau public transport feeds, and OpenStreetMap contributors. Availability and licensing vary by source and region. Source links and known coverage limits are listed in the app's Coverage page.

Map and route coverage is not guaranteed to be complete. OpenStreetMap features depend on community mapping, and live arrival feeds may be unavailable or delayed. Transit Compass does not require a paid map account for its main OpenStreetMap view.

## Run locally

Requirements: Node.js 22.12.0 or newer and npm.

    npm ci
    npm run dev

Open http://localhost:3000. The app needs an internet connection for map tiles, place search and upstream transport feeds.

Useful checks:

    npm test
    npm run test:browser
    npm run cf:build

## Project overview

- src/app contains pages and API handlers.
- src/app/components contains the journey planner, maps and route interfaces.
- src/data contains imported transport catalogues and public-data adapters.
- src/engine contains route search and scoring.
- src/browser contains the browser transport worker used by the free static deployment.
- scripts contains data import and build utilities.

## Contributing and data use

Please include the region, route or place, what you expected, and what appeared instead when reporting a data problem. Do not include personal location history or account credentials.

Transit Compass is independent and is not affiliated with transport operators or map providers. Operator names identify services and data sources. OpenStreetMap data is © OpenStreetMap contributors and is available under the Open Database License. Third-party data remains subject to its provider's terms.
