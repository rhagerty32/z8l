import AppKit
import SwiftUI

struct PersonAvatar: View {
    var person: Person
    var size: CGFloat = 28

    var body: some View {
        avatar
            .frame(width: size, height: size)
            .clipShape(Circle())
            .accessibilityLabel(person.name)
    }

    @ViewBuilder
    private var avatar: some View {
        if let url = person.photoURL, let image = NSImage(contentsOf: url) {
            Image(nsImage: image)
                .resizable()
                .scaledToFill()
        } else {
            Text(person.initials)
                .font(.system(size: max(10, size * 0.36), weight: .semibold))
                .foregroundStyle(person.color.onColor)
                .frame(width: size, height: size)
                .background(person.color.color, in: Circle())
        }
    }
}

struct AvatarStack: View {
    var people: [Person]
    var size: CGFloat = 28

    var body: some View {
        let shown = Array(people.prefix(3))
        ZStack(alignment: .leading) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { index, person in
                PersonAvatar(person: person, size: size)
                    .offset(x: CGFloat(index) * (size * 0.64))
                    .zIndex(Double(shown.count - index))
            }
        }
        .frame(width: stackWidth(count: shown.count), height: size, alignment: .leading)
    }

    private func stackWidth(count: Int) -> CGFloat {
        guard count > 0 else { return size }
        return size + CGFloat(count - 1) * (size * 0.64)
    }
}

/// Overlapping circular avatars for pinned threads (one person, or a cluster).
struct PinnedAvatarCluster: View {
    var people: [Person]
    var diameter: CGFloat = 56

    var body: some View {
        let shown = Array(people.prefix(3))
        ZStack {
            switch shown.count {
            case 0:
                Circle()
                    .fill(Color.secondary.opacity(0.2))
                    .frame(width: diameter, height: diameter)
            case 1:
                pinAvatar(shown[0], size: diameter, ring: false)
            case 2:
                pinAvatar(shown[0], size: diameter * 0.66)
                    .offset(x: -diameter * 0.18, y: diameter * 0.16)
                pinAvatar(shown[1], size: diameter * 0.66)
                    .offset(x: diameter * 0.18, y: -diameter * 0.16)
            default:
                pinAvatar(shown[0], size: diameter * 0.52)
                    .offset(y: -diameter * 0.22)
                pinAvatar(shown[1], size: diameter * 0.52)
                    .offset(x: -diameter * 0.22, y: diameter * 0.18)
                pinAvatar(shown[2], size: diameter * 0.52)
                    .offset(x: diameter * 0.22, y: diameter * 0.18)
            }
        }
        .frame(width: diameter, height: diameter)
    }

    private func pinAvatar(_ person: Person, size: CGFloat, ring: Bool = true) -> some View {
        PersonAvatar(person: person, size: size)
            .overlay {
                if ring {
                    Circle()
                        .strokeBorder(Color(nsColor: .windowBackgroundColor), lineWidth: 2)
                }
            }
            .shadow(color: .black.opacity(0.16), radius: 3.5, y: 1.5)
    }
}
