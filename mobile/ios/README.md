# Transit Compass for iPhone and iPad

On a Mac with Xcode and XcodeGen installed, run `xcodegen generate` in this directory and open `TransitCompass.xcodeproj`. Select your development team in Signing & Capabilities and run the TransitCompass scheme on an iPhone or iPad.

Start a GO journey with the app visible and allow precise location and notifications. GO uses Core Location during the active trip, including when the screen is locked. When you return to the app, the navigation screen requests the latest step. Ending GO or reaching the destination stops location updates.

On a device, check that GO advances while the screen is locked, that the alighting notification opens the active trip, and that ending GO clears the location indicator. The GitHub Actions build checks compilation without an Apple signing identity.
