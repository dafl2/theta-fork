import UIKit

/// The ring with the app in front (F3, iOS ref §2.4): `[Afvis] 124 pt [Besvar]`, labelled underneath;
/// a video call adds a grey "Besvar uden video" 20 pt above and a video icon on Besvar. No swipe, no
/// appear animation. The bottom margin scales 23–41 pt with the screen height.
@MainActor
final class IncomingView: UIView {
    var onAnswer: ((_ withVideo: Bool) -> Void)?
    var onDecline: (() -> Void)?
    private var bottom: NSLayoutConstraint?

    init(video: Bool, strings: CallStrings) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false

        let decline = Self.round(CallButton(symbol: "phone.down.fill", style: .danger), label: strings("decline"))
        decline.button.addTarget(self, action: #selector(declineTapped), for: .touchUpInside)
        let answer = Self.round(CallButton(symbol: video ? "video.fill" : "phone.fill", style: .accept), label: strings("answer"))
        answer.button.addTarget(self, action: #selector(answerTapped), for: .touchUpInside)
        answer.button.tag = video ? 1 : 0

        let row = UIStackView(arrangedSubviews: [decline.stack, answer.stack])
        row.axis = .horizontal
        row.alignment = .top
        row.spacing = 124

        let column = UIStackView(arrangedSubviews: [row])
        column.axis = .vertical
        column.alignment = .center
        column.spacing = 20
        if video {
            var config = UIButton.Configuration.filled()
            config.title = strings("answerWithoutVideo")
            config.image = UIImage(systemName: "video.slash.fill")
            config.imagePadding = 8
            config.baseBackgroundColor = UIColor(white: 1, alpha: 0.25)
            config.baseForegroundColor = .white
            config.cornerStyle = .capsule
            config.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 24, bottom: 12, trailing: 24)
            config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attrs in
                var a = attrs
                a.font = .preferredFont(forTextStyle: .body)
                return a
            }
            let plain = UIButton(configuration: config)
            plain.addTarget(self, action: #selector(answerWithoutVideoTapped), for: .touchUpInside)
            column.insertArrangedSubview(plain, at: 0)
        }

        column.translatesAutoresizingMaskIntoConstraints = false
        addSubview(column)
        let b = column.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -23)
        bottom = b
        NSLayoutConstraint.activate([
            column.topAnchor.constraint(equalTo: topAnchor),
            column.centerXAnchor.constraint(equalTo: centerXAnchor),
            column.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 16),
            b,
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let height = window?.windowScene?.screen.bounds.height ?? bounds.height
        bottom?.constant = -CGFloat(CallLayout.incomingBottomMargin(screenHeight: Double(height)))
    }

    /// A 64 pt circle with its label under it; the label names the button for VoiceOver.
    private static func round(_ button: CallButton, label: String) -> (stack: UIStackView, button: CallButton) {
        button.diameter = 64
        button.accessibilityLabel = label
        let text = UILabel()
        text.text = label
        text.font = .preferredFont(forTextStyle: .subheadline)
        text.adjustsFontForContentSizeCategory = true
        text.textColor = .white
        text.isAccessibilityElement = false
        let stack = UIStackView(arrangedSubviews: [button, text])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 8
        return (stack, button)
    }

    @objc private func declineTapped() { onDecline?() }
    @objc private func answerTapped(_ sender: UIButton) { onAnswer?(sender.tag == 1) }
    @objc private func answerWithoutVideoTapped() { onAnswer?(false) }
}
