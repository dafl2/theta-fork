import UIKit

/// Build A's temporary call screen (Task 5 replaces it): the name, the status or the timer, mute and
/// hang up. Enough to hear and to talk.
@MainActor
final class MinimalCallViewController: UIViewController {
    private weak var controller: CallController?
    private let name = UILabel()
    private let status = UILabel()
    private let mute = UIButton(type: .system)
    private let hangUp = UIButton(type: .system)
    private var ticker: Timer?

    init(controller: CallController) {
        self.controller = controller
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        name.font = .preferredFont(forTextStyle: .title1)
        name.textColor = .white
        name.textAlignment = .center
        name.adjustsFontForContentSizeCategory = true
        status.font = .preferredFont(forTextStyle: .body)
        status.textColor = UIColor(white: 1, alpha: 0.8)
        status.textAlignment = .center
        status.adjustsFontForContentSizeCategory = true
        for (b, color) in [(mute, UIColor(white: 1, alpha: 0.2)), (hangUp, UIColor.systemRed)] {
            b.backgroundColor = color
            b.tintColor = .white
            b.layer.cornerRadius = 28
            b.widthAnchor.constraint(equalToConstant: 56).isActive = true
            b.heightAnchor.constraint(equalToConstant: 56).isActive = true
        }
        hangUp.setImage(UIImage(systemName: "phone.down.fill"), for: .normal)
        mute.addTarget(self, action: #selector(muteTapped), for: .touchUpInside)
        hangUp.addTarget(self, action: #selector(hangUpTapped), for: .touchUpInside)

        let top = UIStackView(arrangedSubviews: [name, status])
        top.axis = .vertical
        top.spacing = 3
        let buttons = UIStackView(arrangedSubviews: [mute, hangUp])
        buttons.spacing = 16
        for v in [top, buttons] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: g.topAnchor, constant: 48),
            top.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
            top.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16),
            buttons.centerXAnchor.constraint(equalTo: g.centerXAnchor),
            buttons.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -32),
        ])
        ticker = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.render() }
        }
        render()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        ticker?.invalidate()
        ticker = nil
    }

    func render() {
        guard isViewLoaded, let c = controller else { return }
        let strings = c.strings
        let s = c.state
        name.text = c.title
        if let key = s.status {
            status.text = strings(key.rawValue)
        } else if let at = s.connectedAt {
            status.text = callDuration(Int(Date().timeIntervalSince(at)))
        } else {
            status.text = nil
        }
        mute.setImage(UIImage(systemName: s.micOn ? "mic.fill" : "mic.slash.fill"), for: .normal)
        mute.accessibilityLabel = strings(s.micOn ? "micOn" : "micOff")
        hangUp.accessibilityLabel = strings("hangUp")
    }

    @objc private func muteTapped() { controller?.muteTapped() }

    @objc private func hangUpTapped() { controller?.hangUpTapped() }
}
