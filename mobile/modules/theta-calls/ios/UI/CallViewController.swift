import AVFoundation
import UIKit

/// The 1:1 call (iOS ref §2.4, §3), back to front: the blurred avatar on black, `videoLayer` (Task 6's
/// remote video), the top gradient with the back chevron, the name and the status, then either the
/// incoming buttons (ringing) or the controls sheet. Portrait only.
@MainActor
final class CallViewController: UIViewController, UIGestureRecognizerDelegate {
    private weak var controller: CallController?
    private let strings: CallStrings

    private let avatar = UIImageView()
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .dark))
    /// Task 6 puts the remote video here.
    let videoLayer = UIView()
    private let top = GradientView()
    private let back = UIButton(type: .system)
    private let name = MarqueeLabel()
    private let status = UILabel()
    private let sheet: ControlsSheet
    private let pill = TogglePill()
    private var incoming: IncomingView?

    private var ticker: Timer?
    private var avatarURL: URL?
    private var controlsVisible = true
    private var hideItem: DispatchWorkItem?
    private var blinking = false
    private var lastHaptic: Date?
    private var seenMic: Bool?
    private var routeObserver: NSObjectProtocol?

    init(controller: CallController) {
        self.controller = controller
        strings = controller.strings
        sheet = ControlsSheet(strings: controller.strings)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        avatar.contentMode = .scaleAspectFill
        avatar.clipsToBounds = true
        avatar.isAccessibilityElement = false
        for v in [avatar, blur, videoLayer] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
            NSLayoutConstraint.activate([
                v.topAnchor.constraint(equalTo: view.topAnchor),
                v.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                v.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                v.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            ])
        }

        // The header: black 60% to clear, the chevron 40×40, the name, the status 3 pt under it.
        top.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(top)
        back.setImage(UIImage(systemName: "chevron.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        back.tintColor = .white
        back.accessibilityLabel = strings("minimise")
        back.addTarget(self, action: #selector(backTapped), for: .touchUpInside)
        status.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedDigitSystemFont(ofSize: 17, weight: .regular))
        status.adjustsFontForContentSizeCategory = true
        status.textColor = .white
        status.textAlignment = .center
        status.layer.shadowColor = UIColor.black.cgColor
        status.layer.shadowOpacity = 0.25
        status.layer.shadowRadius = 4
        status.layer.shadowOffset = .zero
        for v in [back, name, status] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            top.addSubview(v)
        }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: view.topAnchor),
            top.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            top.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            back.topAnchor.constraint(equalTo: g.topAnchor, constant: 4),
            back.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 8),
            back.widthAnchor.constraint(equalToConstant: 40),
            back.heightAnchor.constraint(equalToConstant: 40),
            name.topAnchor.constraint(equalTo: back.bottomAnchor, constant: 8),
            name.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 24),
            name.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -24),
            status.topAnchor.constraint(equalTo: name.bottomAnchor, constant: 3),
            status.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 24),
            status.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -24),
            top.bottomAnchor.constraint(equalTo: status.bottomAnchor, constant: 32),
        ])

        // The sheet: at most 512 wide, on the bottom edge.
        view.addSubview(sheet)
        let full = sheet.widthAnchor.constraint(equalTo: view.widthAnchor)
        full.priority = .defaultHigh
        NSLayoutConstraint.activate([
            sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            sheet.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            sheet.widthAnchor.constraint(lessThanOrEqualToConstant: 512),
            full,
        ])
        sheet.onAudio = { [weak self] in self?.controller?.speakerTapped(); self?.poke() }
        sheet.onFlip = { [weak self] in self?.controller?.flipTapped(); self?.poke() }
        sheet.onVideo = { [weak self] in self?.controller?.cameraButtonTapped(); self?.poke() }
        sheet.onMic = { [weak self] in self?.controller?.micButtonTapped(); self?.poke() }
        sheet.onHangUp = { [weak self] in self?.controller?.hangUpTapped() }

        view.addSubview(pill)
        NSLayoutConstraint.activate([
            pill.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            pill.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            pill.bottomAnchor.constraint(equalTo: sheet.topAnchor, constant: -16),
        ])

        let tap = UITapGestureRecognizer(target: self, action: #selector(callTapped))
        tap.delegate = self
        view.addGestureRecognizer(tap)
        render()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        ticker?.invalidate()
        // The timer refreshes every 1/20 s.
        ticker = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.renderStatus() }
        }
        // A headset in or out: the audio button follows.
        if routeObserver == nil {
            routeObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.render() }
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        ticker?.invalidate()
        ticker = nil
        if let o = routeObserver { NotificationCenter.default.removeObserver(o) }
        routeObserver = nil
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        sheet.setSafeBottom(view.safeAreaInsets.bottom)
    }

    // MARK: - Rendering

    func render() {
        guard isViewLoaded, let c = controller else { return }
        let s = c.state
        name.text = c.peer.name
        name.scrolls = !s.cameraOn
        loadAvatar(c.peer.avatar)
        renderStatus()

        let ringing = s.phase == .incoming
        if ringing && incoming == nil {
            let v = IncomingView(video: s.isGroup || s.media == .video, strings: strings)
            v.onAnswer = { [weak self] video in self?.controller?.answerInApp(withVideo: video) }
            v.onDecline = { [weak self] in self?.controller?.hangUpTapped() }
            view.insertSubview(v, belowSubview: pill)
            NSLayoutConstraint.activate([
                v.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                v.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                v.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            ])
            incoming = v
        } else if !ringing, let v = incoming {
            v.removeFromSuperview()
            incoming = nil
        }
        sheet.isHidden = ringing

        let external = AudioSession.hasExternalRoute
        let audio = AudioPolicy.audioButtonVisible(external: external, cameraOn: s.cameraOn)
        sheet.render(.init(
            controls: CallLayout.controls(audioVisible: audio, cameraOn: s.cameraOn, connected: s.connectedAt != nil),
            micOn: s.micOn, micAvailable: s.micAvailable, cameraOn: s.cameraOn, externalRoute: external,
            speakerOn: c.speaker, output: AudioSession.output),
            width: view.bounds.width, compact: traitCollection.horizontalSizeClass == .compact)

        // The pill names a mic that changed; without a microphone the notice says it.
        if let seen = seenMic, seen != s.micOn, s.micAvailable {
            pill.show(strings(s.micOn ? "micOn" : "micOff"))
        }
        seenMic = s.micOn
        scheduleAutoHide()
    }

    private func renderStatus() {
        guard let c = controller else { return }
        let s = c.state
        if let key = s.status {
            status.text = strings(key.rawValue)
        } else if let at = s.connectedAt {
            status.text = callDuration(Int(Date().timeIntervalSince(at)))
        } else {
            status.text = nil
        }
        // Reconnecting blinks: alpha 1 to 0.2 over 0.7 s and back, until it is over; then 1 at once.
        let blink = s.status == .reconnecting
        guard blink != blinking else { return }
        blinking = blink
        if blink {
            let a = CABasicAnimation(keyPath: "opacity")
            a.fromValue = 1
            a.toValue = 0.2
            a.duration = 0.7
            a.autoreverses = true
            a.repeatCount = .infinity
            a.isRemovedOnCompletion = false
            status.layer.add(a, forKey: "blink")
        } else {
            status.layer.removeAnimation(forKey: "blink")
            status.layer.opacity = 1
        }
    }

    private func loadAvatar(_ url: URL?) {
        guard let url, url != avatarURL else { return }
        avatarURL = url
        Task { @MainActor [weak self] in
            guard let loaded = try? await URLSession.shared.data(from: url), let image = UIImage(data: loaded.0) else { return }
            guard let self, self.avatarURL == url else { return }
            self.avatar.image = image
        }
    }

    func showPill(_ text: String) { pill.show(text) }

    /// Longer than a toggle's pill: a sentence.
    func showNotice(_ text: String) { pill.show(text, hold: 2 * CallConstants.togglePill) }

    // MARK: - Controls: auto-hide (iOS ref §3.3)

    private var autoHides: Bool {
        guard let c = controller else { return false }
        return AutoHide.runs(remoteVideoOn: c.remoteVideoOn, phase: c.state.phase, controlsForced: UIAccessibility.isVoiceOverRunning)
    }

    /// Shows them, and starts the 5 s again.
    func showControls() {
        setControls(visible: true)
        scheduleAutoHide()
    }

    /// The other person's video came on: the controls show, with a success haptic at most every 5 s.
    func remoteVideoChanged(_ on: Bool) {
        if on, controller?.haptics == true, lastHaptic.map({ Date().timeIntervalSince($0) >= CallConstants.remoteVideoHapticThrottle }) ?? true {
            lastHaptic = Date()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        }
        showControls()
    }

    private func poke() {
        hideItem?.cancel()
        hideItem = nil
        scheduleAutoHide()
    }

    private func scheduleAutoHide() {
        guard autoHides else {
            hideItem?.cancel()
            hideItem = nil
            if !controlsVisible { setControls(visible: true) }
            return
        }
        guard controlsVisible, hideItem == nil else { return }
        let item = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.hideItem = nil
                if self.autoHides { self.setControls(visible: false) }
            }
        }
        hideItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + CallConstants.autoHide, execute: item)
    }

    /// The header and the sheet fade over 0.15 s.
    private func setControls(visible: Bool) {
        guard visible != controlsVisible else { return }
        controlsVisible = visible
        if visible { hideItem?.cancel(); hideItem = nil }
        UIView.animate(withDuration: 0.15, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            self.top.alpha = visible ? 1 : 0
            self.sheet.alpha = visible ? 1 : 0
        }
        top.isUserInteractionEnabled = visible
        sheet.isUserInteractionEnabled = visible
    }

    @objc private func callTapped() {
        if controlsVisible {
            if autoHides { setControls(visible: false) }
        } else {
            showControls()
        }
    }

    /// A tap on a button, the sheet or the ring's buttons is theirs, not the call's.
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var v = touch.view
        while let x = v {
            if x is UIControl || x === sheet || x === incoming { return false }
            v = x.superview
        }
        return true
    }

    @objc private func backTapped() { controller?.minimise() }
}

/// Black 60% at the top to clear.
@MainActor
final class GradientView: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }

    override init(frame: CGRect) {
        super.init(frame: frame)
        guard let g = layer as? CAGradientLayer else { return }
        g.colors = [UIColor(white: 0, alpha: 0.6).cgColor, UIColor.clear.cgColor]
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}
