New Feature: Share YouTube Links Directly to Remote Mac

I want Remote Mac to become a native Android Share Target.

When I am watching a YouTube video or listening to YouTube Music and tap Android’s Share button, I want Remote Mac to appear as one of the available sharing destinations.

For example, the Android share sheet currently looks similar to:

* WhatsApp
* Messages
* Instagram Stories
* X
* Gmail
* Copy link
* Quick Share
* Share with other apps

I want Remote Mac to appear in this share sheet as well.

Expected User Flow

Scenario 1 — YouTube

1. User opens YouTube.
2. User opens a video.
3. User taps Share.
4. Android opens the native share sheet.
5. User selects Remote Mac.
6. Remote Mac receives the shared YouTube URL.
7. Remote Mac identifies it as a YouTube video URL.
8. Remote Mac sends a command to the connected MacBook.
9. The Mac receiver opens the YouTube URL in the Mac’s default browser.

Example:

YouTube
    ↓
Share
    ↓
Remote Mac
    ↓
Android app receives URL
    ↓
Remote Mac transmitter sends command
    ↓
Mac receiver
    ↓
Open YouTube URL on Mac

Scenario 2 — YouTube Music

The same functionality should work when sharing a YouTube Music track.

Example:

YouTube Music
    ↓
Share
    ↓
Remote Mac
    ↓
Android app receives URL
    ↓
Remote Mac transmitter sends command
    ↓
Mac receiver
    ↓
Open YouTube Music URL on Mac

Android Implementation Requirements

Implement Remote Mac as an Android ACTION_SEND share target.

The application should:

* Register an appropriate Android intent filter for shared text.
* Accept text/plain.
* Correctly receive URLs shared by:
    * YouTube
    * YouTube Music
    * Chrome
    * Other applications that share URLs
* Extract the URL from Intent.EXTRA_TEXT.
* Handle Android’s native share-sheet lifecycle correctly.
* Avoid requiring the user to manually copy/paste the URL.
* Launch the Remote Mac app only when Remote Mac is selected from the Android share sheet.
* After receiving the URL, immediately process it as a Remote Mac command.

The implementation should work with modern Android versions and follow current Android sharing/intent best practices.

Share Target Label

The Android share sheet should display:

Remote Mac

Use the application’s existing Remote Mac icon.

Do not create a second application or separate share utility.

URL Detection

When Remote Mac receives a shared URL, identify the source/type where possible.

At minimum support:

YouTube

Examples:

https://www.youtube.com/watch?v=VIDEO_ID
https://youtu.be/VIDEO_ID
https://youtube.com/shorts/VIDEO_ID

YouTube Music

Examples:

https://music.youtube.com/watch?v=VIDEO_ID
https://music.youtube.com/playlist?list=PLAYLIST_ID

Do not rely exclusively on the URL to determine the application if Android provides useful metadata about the originating application.

The implementation should be robust enough to handle URLs containing additional query parameters.

Remote Mac Command

Do not simply open the URL on the Android phone.

The primary purpose of this feature is:

Share on phone → send to Mac → open on Mac

Create or extend the existing Remote Mac command protocol to support a command similar to:

{
  "type": "OPEN_URL",
  "url": "https://www.youtube.com/watch?v=...",
  "source": "youtube"
}

For YouTube Music:

{
  "type": "OPEN_URL",
  "url": "https://music.youtube.com/watch?v=...",
  "source": "youtube_music"
}

Adapt this structure to the existing Remote Mac communication protocol instead of introducing a completely separate networking mechanism.

Mac Receiver

The Mac receiver should:

1. Receive the OPEN_URL command.
2. Validate that the URL is a valid HTTP/HTTPS URL.
3. Open the URL using the existing macOS URL-opening mechanism.
4. Open it in the Mac’s default browser unless Remote Mac already has a browser-specific configuration.
5. Return a success/failure response to the Android transmitter if the existing protocol supports acknowledgements.

Use the existing Remote Mac receiver architecture rather than creating a new standalone server.

Connection Handling

If the phone is not currently connected to the Mac:

* Do not silently lose the shared URL.
* Display a clear message such as:

“Mac is not connected.”

Provide an appropriate action to reconnect.

If the app can already maintain/re-establish the Remote Mac connection in the background, use the existing mechanism.

Do not duplicate the existing connection-management implementation.

UX

When Remote Mac is selected from the share sheet, the experience should be extremely fast.

Ideal flow:

Tap Share
→ Tap Remote Mac
→ URL sent to Mac
→ Mac opens URL

Avoid showing a full-screen UI unless necessary.

A small confirmation such as:

“Opening on Mac…”

followed by:

“Opened on Mac”

is sufficient.

If there is an error:

“Couldn’t open on Mac — Mac is not connected.”

Use the application’s existing UI/toast/snackbar design language.

Important: Preserve Existing Functionality

Do not break any existing Remote Mac features.

Before implementing this:

1. Inspect the existing Android transmitter architecture.
2. Inspect the existing Mac receiver architecture.
3. Identify the existing communication protocol.
4. Reuse existing networking/connection abstractions.
5. Reuse existing command/message models where possible.
6. Follow the project’s existing coding conventions.
7. Do not introduce unnecessary dependencies.

Testing

Test the complete flow with:

YouTube

YouTube → Share → Remote Mac → Mac opens YouTube video

YouTube Music

YouTube Music → Share → Remote Mac → Mac opens YouTube Music

Chrome

Chrome → Share → Remote Mac → Mac opens shared URL

Invalid/non-URL text

Ensure Remote Mac handles shared text that isn’t a URL gracefully.

Mac disconnected

Ensure the user receives a clear error instead of the request silently failing.

Background/app state

Test when:

* Remote Mac Android app is open.
* Remote Mac Android app is in the background.
* Remote Mac Android app has been removed from recent apps, where Android permits the share target flow.
* Mac receiver is connected.
* Mac receiver is disconnected.

Deliverables

Implement the feature completely, including:

1. Android share-target intent configuration.
2. Share intent handling.
3. URL extraction and validation.
4. YouTube/YouTube Music URL detection.
5. Integration with the existing Remote Mac transmitter protocol.
6. OPEN_URL command handling.
7. Mac receiver URL opening.
8. Connection/error handling.
9. User feedback.
10. Tests where the existing project structure supports them.

Before making changes, inspect the existing codebase and explain briefly:

* Where the Android share target should be implemented.
* Where the shared URL should enter the existing command pipeline.
* Which existing transmitter/receiver protocol should be reused.
* Which files you intend to modify.

Then implement the feature end-to-end.

Do not create a mock implementation. This should be integrated with the actual existing Remote Mac transmitter and Mac receiver.