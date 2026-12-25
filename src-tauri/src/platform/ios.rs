//! The iPhone side of [`crate::platform`]: UIKit, UserNotifications, LocalAuthentication and the few libc calls the
//! phone build needs. Everything here is a small, safe wrapper; the decisions live in [`crate::lifecycle`],
//! [`crate::share`] and [`crate::biometric`].
//!
//! UIKit is main-thread only. Functions that touch it take their [`MainThreadMarker`] themselves and return an error
//! (or do nothing) off the main thread; callers hop with `AppHandle::run_on_main_thread`.
//!
//! Why not the official haptics, biometric and notification plugins:
//! * haptics is three UIKit calls, and `objc2-ui-kit` is already in the tree (tao, wry);
//! * the biometric plugin answers yes or no, which protects nothing by itself; [`crate::biometric`] puts the secret in
//!   the keychain behind Face ID instead, so there is no answer to fake;
//! * the notification plugin's iOS delegate force-unwraps a table of the notifications *this process* sent
//!   (`NotificationHandler.swift`, `toActiveNotification`), so tapping a reminder scheduled before the app was last
//!   closed would crash the launch it causes. That is the normal case for a reminder on a phone.

use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::Arc;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, NSObjectProtocol, ProtocolObject};
use objc2::{MainThreadMarker, MainThreadOnly, msg_send, sel};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{
    NSArray, NSError, NSNotification, NSNotificationCenter, NSNotificationName, NSString, NSURL,
};
use objc2_ui_kit::{
    UIActivityType, UIActivityViewController, UIApplication,
    UIApplicationDidBecomeActiveNotification, UIApplicationDidEnterBackgroundNotification,
    UIApplicationProtectedDataWillBecomeUnavailable, UIApplicationWillEnterForegroundNotification,
    UIBackgroundTaskInvalid, UIColor, UIImpactFeedbackGenerator, UIImpactFeedbackStyle,
    UIKeyboardFrameEndUserInfoKey, UIKeyboardWillChangeFrameNotification,
    UIKeyboardWillHideNotification, UINotificationFeedbackGenerator, UINotificationFeedbackType,
    UIPrintInteractionController, UISelectionFeedbackGenerator, UIUserInterfaceStyle, UIView,
    UIViewAutoresizing, UIViewController, UIWindow, UIWindowScene,
};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
    UNNotificationSound, UNTimeIntervalNotificationTrigger, UNUserNotificationCenter,
};

use crate::lifecycle::PlannedNotification;

// ───────────────────────────────────────────────────────────────────────────── life cycle

/// What iOS just did to the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LifeEvent {
    /// The app left the screen. iOS takes the app switcher's picture and suspends the process soon after.
    EnteredBackground,
    /// The app is about to be on screen again.
    WillEnterForeground,
    /// The app is on screen and takes touches.
    BecameActive,
    /// The phone was locked (sent only when it has a passcode).
    DeviceLocked,
}

/// Receives [`LifeEvent`]s on the main thread. Must return quickly.
pub type LifeHandler = Arc<dyn Fn(LifeEvent) + Send + Sync + 'static>;

type Token = Retained<ProtocolObject<dyn NSObjectProtocol>>;

/// The registered observers; dropping it unregisters them.
pub struct LifeWatcher {
    center: Retained<NSNotificationCenter>,
    tokens: Vec<Token>,
}

// SAFETY: `NSNotificationCenter` is documented as thread-safe, and the observer tokens are opaque objects that are only
// ever handed back to `removeObserver:`, which may be called from any thread.
unsafe impl Send for LifeWatcher {}

impl Drop for LifeWatcher {
    fn drop(&mut self) {
        for token in self.tokens.drain(..) {
            let observer: &AnyObject = (*token).as_ref();
            // SAFETY: `token` was returned by `addObserverForName:object:queue:usingBlock:` on this same center.
            unsafe { self.center.removeObserver(observer) };
        }
    }
}

/// Observes the app's life cycle and forwards it to `handler`.
///
/// # Errors
/// When called off the main thread.
pub fn watch_life(handler: &LifeHandler) -> Result<LifeWatcher, String> {
    if MainThreadMarker::new().is_none() {
        return Err("life cycle observers must be registered on the main thread".into());
    }
    let center = NSNotificationCenter::defaultCenter();
    // SAFETY: immutable `NSString` constants exported by UIKit, valid for the life of the process.
    let names: [(&NSNotificationName, LifeEvent); 4] = unsafe {
        [
            (
                UIApplicationDidEnterBackgroundNotification,
                LifeEvent::EnteredBackground,
            ),
            (
                UIApplicationWillEnterForegroundNotification,
                LifeEvent::WillEnterForeground,
            ),
            (
                UIApplicationDidBecomeActiveNotification,
                LifeEvent::BecameActive,
            ),
            (
                UIApplicationProtectedDataWillBecomeUnavailable,
                LifeEvent::DeviceLocked,
            ),
        ]
    };
    let tokens = names
        .into_iter()
        .map(|(name, event)| {
            let handler = Arc::clone(handler);
            let block = RcBlock::new(move |_note: NonNull<NSNotification>| {
                let call = std::panic::AssertUnwindSafe(|| handler(event));
                // A panic must not unwind into UIKit (it would abort the app).
                if std::panic::catch_unwind(call).is_err() {
                    tracing::error!(?event, "life cycle handler panicked");
                }
            });
            // SAFETY: `obj` and `queue` are nil, so the block runs synchronously on the posting (main) thread; it only
            // captures a `Send + Sync` handler. The center copies the block.
            unsafe {
                center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block)
            }
        })
        .collect();
    Ok(LifeWatcher { center, tokens })
}

/// Asks iOS for time to finish work after the app left the screen (about 30 s). Returns the task id to pass to
/// [`end_background_task`], or `None` when iOS gives none (or off the main thread). If the time runs out first the
/// task is ended here, because iOS kills an app that lets it expire.
#[must_use]
pub fn begin_background_task(name: &str) -> Option<usize> {
    let mtm = MainThreadMarker::new()?;
    let app = UIApplication::sharedApplication(mtm);
    // SAFETY: an immutable constant exported by UIKit.
    let invalid = unsafe { UIBackgroundTaskInvalid };
    let id = Rc::new(Cell::new(invalid));
    let expired = Rc::clone(&id);
    let on_expiry = RcBlock::new(move || {
        tracing::warn!("iOS ended the background time before the work finished");
        // UIKit calls the expiration handler on the main thread.
        if let Some(mtm) = MainThreadMarker::new() {
            UIApplication::sharedApplication(mtm).endBackgroundTask(expired.get());
        }
    });
    let task = app.beginBackgroundTaskWithName_expirationHandler(
        Some(&NSString::from_str(name)),
        Some(&on_expiry),
    );
    id.set(task);
    (task != invalid).then_some(task)
}

/// Ends a task from [`begin_background_task`]. Main thread only (ignored elsewhere). Ending one twice is harmless.
pub fn end_background_task(id: usize) {
    if let Some(mtm) = MainThreadMarker::new() {
        UIApplication::sharedApplication(mtm).endBackgroundTask(id);
    }
}

// ───────────────────────────────────────────────────────────────────────────── windows

fn key_window(mtm: MainThreadMarker) -> Option<Retained<UIWindow>> {
    let mut any = None;
    for scene in UIApplication::sharedApplication(mtm).connectedScenes() {
        let Some(scene) = scene.downcast_ref::<UIWindowScene>() else {
            continue;
        };
        for window in scene.windows() {
            if window.isKeyWindow() {
                return Some(window);
            }
            any.get_or_insert(window);
        }
    }
    any
}

/// The view controller on top of everything the app shows, to present a system sheet from.
fn top_view_controller(mtm: MainThreadMarker) -> Option<Retained<UIViewController>> {
    let mut top = key_window(mtm)?.rootViewController()?;
    while let Some(next) = top.presentedViewController() {
        if next.isBeingDismissed() {
            break;
        }
        top = next;
    }
    Some(top)
}

/// Receives the keyboard's height over the app in points, `0.0` when it is down, on the main thread.
pub type KeyboardHandler = Arc<dyn Fn(f64) + Send + Sync + 'static>;

/// Tells `handler` how much of the window the keyboard is about to cover. The web view does not: in a `WKWebView` of an
/// app (unlike in Safari) the page's visual viewport keeps its size, so a sheet at the bottom stayed under the keys.
///
/// # Errors
/// When called off the main thread.
pub fn watch_keyboard(handler: &KeyboardHandler) -> Result<LifeWatcher, String> {
    if MainThreadMarker::new().is_none() {
        return Err("keyboard observers must be registered on the main thread".into());
    }
    let center = NSNotificationCenter::defaultCenter();
    // SAFETY: immutable `NSString` constants exported by UIKit, valid for the life of the process.
    let names: [(&NSNotificationName, bool); 2] = unsafe {
        [
            (UIKeyboardWillChangeFrameNotification, true),
            (UIKeyboardWillHideNotification, false),
        ]
    };
    let tokens = names
        .into_iter()
        .map(|(name, up)| {
            let handler = Arc::clone(handler);
            let block = RcBlock::new(move |note: NonNull<NSNotification>| {
                let call = std::panic::AssertUnwindSafe(|| {
                    // SAFETY: UIKit passes a live notification for the length of the call.
                    let note = unsafe { note.as_ref() };
                    handler(if up { covered_by_keyboard(note) } else { 0.0 });
                });
                // A panic must not unwind into UIKit (it would abort the app).
                if std::panic::catch_unwind(call).is_err() {
                    tracing::error!("keyboard handler panicked");
                }
            });
            // SAFETY: as in `watch_life`: no queue, so the block runs on the posting (main) thread; the center copies it.
            unsafe {
                center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &block)
            }
        })
        .collect();
    Ok(LifeWatcher { center, tokens })
}

/// How much of the window the keyboard will cover once it has moved, from the notification that announces it.
fn covered_by_keyboard(note: &NSNotification) -> f64 {
    let Some(window) = MainThreadMarker::new().and_then(key_window) else {
        return 0.0;
    };
    // SAFETY: `userInfo` is a dictionary or nil, and UIKit documents an `NSValue` holding a `CGRect` (in screen
    // coordinates) under this key; both are checked for nil before use.
    let frame: Option<CGRect> = unsafe {
        let info: Option<Retained<AnyObject>> = msg_send![note, userInfo];
        let value: Option<Retained<AnyObject>> = match &info {
            Some(info) => msg_send![&**info, objectForKey: UIKeyboardFrameEndUserInfoKey],
            None => None,
        };
        value.map(|v| msg_send![&*v, CGRectValue])
    };
    let height = window.bounds().size.height;
    frame.map_or(0.0, |f| (height - f.origin.y).clamp(0.0, height))
}

/// Settles the web view into the app. The fade iOS 26 and later draw where a page scrolls under the status bar goes:
/// the page has a bar of its own there, and the fade keeps the colours the app was started with. With `follow` the web
/// view has the launch screen's colour, light or dark with the phone, until the page is drawn, so nothing flashes.
/// Main thread only (ignored elsewhere).
pub fn settle_webview(webview: &tauri::webview::PlatformWebview, follow: bool) {
    if MainThreadMarker::new().is_none() {
        return;
    }
    // SAFETY: on iOS `inner` is the live `WKWebView` that `webview` keeps, and `scrollView` never returns nil. The
    // edge effects are asked for first, so nothing is sent to an older iOS that does not know them.
    unsafe {
        let Some(view) = webview.inner().cast::<AnyObject>().as_ref() else {
            return;
        };
        let scroll: Retained<AnyObject> = msg_send![view, scrollView];
        if follow && let Some(canvas) = UIColor::colorNamed(&NSString::from_str("LaunchCanvas")) {
            let () = msg_send![view, setOpaque: Bool::NO];
            let () = msg_send![view, setBackgroundColor: &*canvas];
            let () = msg_send![&*scroll, setBackgroundColor: &*canvas];
        }
        let known: Bool = msg_send![&*scroll, respondsToSelector: sel!(topEdgeEffect)];
        if known.as_bool() {
            let top: Retained<AnyObject> = msg_send![&*scroll, topEdgeEffect];
            let () = msg_send![&*top, setHidden: Bool::YES];
            let bottom: Retained<AnyObject> = msg_send![&*scroll, bottomEdgeEffect];
            let () = msg_send![&*bottom, setHidden: Bool::YES];
        }
    }
}

/// Marks the cover view among the window's subviews.
const COVER_TAG: isize = 0x55_4e_4f_54;

/// Puts a plain view over the app, so the app switcher's picture shows no content: in `color`, or in the system
/// background when the app follows the phone's appearance. Main thread only (ignored elsewhere).
pub fn show_cover(color: Option<(u8, u8, u8)>) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Some(window) = key_window(mtm) else {
        return;
    };
    if window.viewWithTag(COVER_TAG).is_some() {
        return;
    }
    let color = match color {
        Some((red, green, blue)) => {
            let channel = |c: u8| f64::from(c) / 255.0;
            UIColor::colorWithRed_green_blue_alpha(channel(red), channel(green), channel(blue), 1.0)
        }
        None => UIColor::systemBackgroundColor(),
    };
    let cover = UIView::initWithFrame(UIView::alloc(mtm), window.bounds());
    cover.setBackgroundColor(Some(&color));
    cover.setAutoresizingMask(
        UIViewAutoresizing::FlexibleWidth | UIViewAutoresizing::FlexibleHeight,
    );
    cover.setTag(COVER_TAG);
    window.addSubview(&cover);
}

/// Removes the view from [`show_cover`]. Main thread only.
pub fn hide_cover() {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    if let Some(cover) = key_window(mtm).and_then(|w| w.viewWithTag(COVER_TAG)) {
        cover.removeFromSuperview();
    }
}

/// Makes the status bar, keyboard, pickers and system sheets light or dark; `None` follows the phone. (tao has no
/// `set_theme` on iOS.) Main thread only (ignored elsewhere).
pub fn set_appearance(dark: Option<bool>) {
    let Some(window) = MainThreadMarker::new().and_then(key_window) else {
        return;
    };
    window.setOverrideUserInterfaceStyle(match dark {
        Some(true) => UIUserInterfaceStyle::Dark,
        Some(false) => UIUserInterfaceStyle::Light,
        None => UIUserInterfaceStyle::Unspecified,
    });
}

// ───────────────────────────────────────────────────────────────────────────── system sheets

/// Opens the share sheet (Save to Files, AirDrop, Mail, …) for `files`. `closed` runs once, on the main thread, when
/// the sheet is gone: `true` when something was done with the files. Every activity has its own copy by then.
///
/// # Errors
/// Off the main thread, or when the app has no window to present from (`closed` is then dropped, not called).
pub fn share_files(files: &[PathBuf], closed: impl FnOnce(bool) + 'static) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("the share sheet needs the main thread")?;
    let top = top_view_controller(mtm).ok_or("no window to share from")?;
    let items: Vec<Retained<AnyObject>> = files
        .iter()
        .filter_map(|p| p.to_str())
        .map(|p| NSURL::fileURLWithPath(&NSString::from_str(p)).into())
        .collect();
    if items.is_empty() {
        return Err("nothing to share".into());
    }
    let items = NSArray::from_retained_slice(&items);
    // SAFETY: the items are file `NSURL`s, a type activity items may have; no custom activities.
    let sheet = unsafe {
        UIActivityViewController::initWithActivityItems_applicationActivities(
            UIActivityViewController::alloc(mtm),
            &items,
            None,
        )
    };
    let closed = RefCell::new(Some(closed));
    let on_close = RcBlock::new(
        move |activity: *mut UIActivityType,
              completed: Bool,
              _returned: *mut NSArray,
              _error: *mut NSError| {
            // Backing out of one activity (closing "Save to Files") also lands here, with the sheet still open. It
            // is over when an activity finished, or when the sheet was dismissed (no activity).
            if (completed.as_bool() || activity.is_null())
                && let Some(closed) = closed.borrow_mut().take()
            {
                closed(completed.as_bool());
            }
        },
    );
    // SAFETY: a valid block of the documented signature; the property copies it.
    unsafe { sheet.setCompletionWithItemsHandler(RcBlock::as_ptr(&on_close)) };
    // On an iPad the sheet is a popover and must know where it comes from (UIKit raises otherwise).
    if let Some(popover) = sheet.popoverPresentationController()
        && let Some(view) = top.view()
    {
        let bounds = view.bounds();
        popover.setSourceView(Some(&view));
        popover.setSourceRect(CGRect::new(
            CGPoint::new(bounds.size.width / 2.0, bounds.size.height),
            CGSize::new(1.0, 1.0),
        ));
    }
    top.presentViewController_animated_completion(&sheet, true, None);
    Ok(())
}

/// Opens the system print sheet (which also saves a PDF) for `webview`.
///
/// # Errors
/// Off the main thread, when this device cannot print, or when the sheet did not open.
pub fn print_webview(webview: &tauri::webview::PlatformWebview) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("printing needs the main thread")?;
    if !UIPrintInteractionController::isPrintingAvailable(mtm) {
        return Err("printing is not available".into());
    }
    // SAFETY: on iOS `inner` is the live `WKWebView` that `webview` keeps, and a `WKWebView` is a `UIView`.
    let view = unsafe { webview.inner().cast::<UIView>().as_ref() }.ok_or("no web view")?;
    let printer = UIPrintInteractionController::sharedPrintController(mtm);
    printer.setPrintFormatter(Some(&view.viewPrintFormatter()));
    // SAFETY: no completion handler.
    let opened = unsafe { printer.presentAnimated_completionHandler(true, std::ptr::null_mut()) };
    if opened {
        Ok(())
    } else {
        Err("the print sheet did not open".into())
    }
}

// ───────────────────────────────────────────────────────────────────────────── haptics

/// A touch of feedback (docs/design/IPHONE.md §3, "Haptics").
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Haptic {
    /// The capture key, a sheet snapping to a detent.
    Press,
    /// A task or habit ticked, a swipe armed.
    Tick,
    /// Saved, the day done, unlocked with Face ID.
    Success,
    /// Something deleted, a wrong password.
    Warning,
}

/// Plays `kind`. Main thread only (ignored elsewhere); iOS itself keeps quiet when haptics are off.
pub fn haptic(kind: Haptic) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    // The view-bound replacement for `initWithStyle:` needs iOS 17.5; the app supports 16.
    #[allow(deprecated)]
    let impact = |style| {
        UIImpactFeedbackGenerator::initWithStyle(UIImpactFeedbackGenerator::alloc(mtm), style)
            .impactOccurred();
    };
    let notify = |kind| UINotificationFeedbackGenerator::new(mtm).notificationOccurred(kind);
    match kind {
        Haptic::Press => impact(UIImpactFeedbackStyle::Light),
        Haptic::Tick => UISelectionFeedbackGenerator::new(mtm).selectionChanged(),
        Haptic::Success => notify(UINotificationFeedbackType::Success),
        Haptic::Warning => notify(UINotificationFeedbackType::Warning),
    }
}

// ───────────────────────────────────────────────────────────────────────────── notifications

/// Asks once whether Ultranote may show notifications; iOS remembers the answer and does not ask again.
pub fn request_notification_permission() {
    let answered = RcBlock::new(|granted: Bool, _error: *mut NSError| {
        tracing::info!(granted = granted.as_bool(), "notification permission");
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &answered,
        );
}

/// Replaces every scheduled notification with `planned`.
pub fn schedule_notifications(planned: &[PlannedNotification]) {
    let center = UNUserNotificationCenter::currentNotificationCenter();
    center.removeAllPendingNotificationRequests();
    for n in planned {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&n.title));
        content.setBody(&NSString::from_str(&n.body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let trigger = UNTimeIntervalNotificationTrigger::triggerWithTimeInterval_repeats(
            n.in_secs.max(1.0),
            false,
        );
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&n.id),
            &content,
            Some(&trigger),
        );
        center.addNotificationRequest_withCompletionHandler(&request, None);
    }
}

/// Takes Ultranote's notifications out of Notification Centre: the app is open and shows due reminders itself.
pub fn clear_delivered_notifications() {
    UNUserNotificationCenter::currentNotificationCenter().removeAllDeliveredNotifications();
}

// ───────────────────────────────────────────────────────────────────────────── biometrics

/// The kind of biometric unlock this device has set up.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Biometry {
    /// Face ID.
    Face,
    /// Touch ID.
    Touch,
}

#[link(name = "LocalAuthentication", kind = "framework")]
unsafe extern "C" {}

/// `LAPolicyDeviceOwnerAuthenticationWithBiometrics`.
const POLICY_BIOMETRICS: isize = 1;

/// A new `LAContext` and whether it can match a face or finger now.
fn biometric_context() -> Option<(Retained<AnyObject>, bool)> {
    let class = AnyClass::get(c"LAContext")?;
    // SAFETY: `+[LAContext new]` returns a new, retained object (or nil).
    let context: Option<Retained<AnyObject>> = unsafe { msg_send![class, new] };
    let context = context?;
    let no_error = std::ptr::null_mut::<*mut NSError>();
    // SAFETY: `-[LAContext canEvaluatePolicy:error:]` takes an `NSInteger` and a nullable out-pointer.
    let ready: bool =
        unsafe { msg_send![&*context, canEvaluatePolicy: POLICY_BIOMETRICS, error: no_error] };
    Some((context, ready))
}

/// Which biometric unlock can be used now: `None` without the hardware, with nobody enrolled, without a passcode, or
/// when the person said no to Face ID for this app.
#[must_use]
pub fn biometry() -> Option<Biometry> {
    let (context, ready) = biometric_context()?;
    if !ready {
        return None;
    }
    // SAFETY: `biometryType` is an `NSInteger` property, set once `canEvaluatePolicy:` has run.
    let kind: isize = unsafe { msg_send![&*context, biometryType] };
    match kind {
        1 => Some(Biometry::Touch),
        2 => Some(Biometry::Face),
        _ => None,
    }
}

/// Why [`read_with_biometrics`] has no secret.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BiometricError {
    /// The person backed out, or iOS did (a call came in).
    Cancelled,
    /// No match, too many tries, or "Enter Password" was chosen.
    UsePassword,
    /// The item is gone: the enrolled faces or fingers changed, or the passcode was turned off.
    Gone,
    /// Anything else (the `OSStatus`).
    Failed(i32),
}

/// Asks for a face or finger, then reads the keychain item `service` / `account` with that answer. Blocks until the
/// person answers; call it off the main thread.
///
/// The item's own access rule asks for the same match and is what protects it. Asking first, and handing the answer
/// to the keychain, makes it one prompt, and makes the simulator ask at all: its keychain ignores access rules.
///
/// # Errors
/// [`BiometricError`].
pub fn read_with_biometrics(
    service: &str,
    account: &str,
    reason: &str,
) -> Result<Vec<u8>, BiometricError> {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::string::CFString;
    use security_framework::passwords::{PasswordOptions, generic_password};

    const USER_CANCEL: isize = -2;
    const SYSTEM_CANCEL: isize = -4;
    const APP_CANCEL: isize = -9;
    const ERR_ITEM_NOT_FOUND: i32 = -25_300;
    const ERR_AUTH_FAILED: i32 = -25_293;
    const ERR_USER_CANCELED: i32 = -128;

    let (context, ready) = biometric_context().ok_or(BiometricError::UsePassword)?;
    if !ready {
        return Err(BiometricError::UsePassword);
    }
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), isize>>();
    let reply = RcBlock::new(move |matched: Bool, error: *mut NSError| {
        // SAFETY: LocalAuthentication passes nil or a valid error for the length of the call.
        let code = unsafe { error.as_ref() }.map_or(0, NSError::code);
        let _ = tx.send(if matched.as_bool() { Ok(()) } else { Err(code) });
    });
    let reason = NSString::from_str(reason);
    // SAFETY: the documented signature; the reason is not empty; the block only sends on a channel, from whatever
    // queue it is called on, and is copied by the receiver.
    let () = unsafe {
        msg_send![&*context, evaluatePolicy: POLICY_BIOMETRICS, localizedReason: &*reason, reply: &*reply]
    };
    // iOS always replies, with an error when it takes the prompt away itself.
    match rx.recv() {
        Ok(Ok(())) => {}
        Ok(Err(USER_CANCEL | SYSTEM_CANCEL | APP_CANCEL)) | Err(_) => {
            return Err(BiometricError::Cancelled);
        }
        Ok(Err(_)) => return Err(BiometricError::UsePassword),
    }

    let mut item = PasswordOptions::new_generic_password(service, account);
    // SAFETY: an immutable constant exported by Security, and a live Objective-C object: `CFType` retains it, and the
    // keychain takes an `LAContext` under this key.
    let answer = unsafe {
        (
            CFString::wrap_under_get_rule(
                security_framework_sys::item::kSecUseAuthenticationContext,
            ),
            CFType::wrap_under_get_rule(Retained::as_ptr(&context).cast()),
        )
    };
    // The crate has no setter for this key.
    #[allow(deprecated)]
    item.query.push(answer);
    generic_password(item).map_err(|e| match e.code() {
        ERR_USER_CANCELED => BiometricError::Cancelled,
        ERR_AUTH_FAILED => BiometricError::UsePassword,
        ERR_ITEM_NOT_FOUND => BiometricError::Gone,
        code => BiometricError::Failed(code),
    })
}

// ───────────────────────────────────────────────────────────────────────────── memory

/// How much more memory the app may use before iOS ends it, in bytes. `None` when iOS does not say.
#[must_use]
pub fn available_memory() -> Option<u64> {
    unsafe extern "C" {
        /// `<os/proc.h>`, iOS 13 and later.
        safe fn os_proc_available_memory() -> usize;
    }
    // Zero means "no limit known" (the simulator).
    Some(os_proc_available_memory() as u64).filter(|b| *b > 0)
}
