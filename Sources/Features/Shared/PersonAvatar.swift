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
