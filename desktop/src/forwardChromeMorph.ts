type Shot = {
  button: DOMRect | null;
  people: DOMRect | null;
  addressing: DOMRect | null;
  buttonNode: HTMLElement | null;
  peopleNode: HTMLElement | null;
  addressingNode: HTMLElement | null;
};

let chipHome: DOMRect | null = null;

function pane(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive)") ?? document.querySelector(".thread-pane");
}

function box(node: HTMLElement | null): DOMRect | null {
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  return rect;
}

export function shotForwardChrome(): Shot {
  const root = pane();
  const buttonNode = root?.querySelector<HTMLElement>(".forward-reopen-btn") ?? null;
  const peopleNode = root?.querySelector<HTMLElement>(".thread-people:not(.is-under):not(.is-away)") ?? null;
  const addressingNode = root?.querySelector<HTMLElement>(".composer-addressing") ?? null;
  const button = box(buttonNode);
  if (button) chipHome = button;
  return {
    button,
    people: box(peopleNode),
    addressing: box(addressingNode),
    buttonNode,
    peopleNode,
    addressingNode,
  };
}

function placeGhost(node: HTMLElement, from: DOMRect): HTMLElement {
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.querySelectorAll("[id]").forEach((item) => item.removeAttribute("id"));
  ghost.classList.add("forward-chrome-ghost");
  ghost.style.left = `${from.left}px`;
  ghost.style.top = `${from.top}px`;
  ghost.style.width = `${from.width}px`;
  ghost.style.height = `${from.height}px`;
  document.body.appendChild(ghost);
  return ghost;
}

function fly(node: HTMLElement, from: DOMRect, to: DOMRect, ms: number) {
  const ghost = placeGhost(node, from);
  const dx = to.left - from.left;
  const dy = to.top - from.top;
  const sx = to.width / Math.max(from.width, 1);
  const sy = to.height / Math.max(from.height, 1);
  ghost.style.transitionDuration = `${ms}ms`;
  window.requestAnimationFrame(() => {
    ghost.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    ghost.style.opacity = "0";
  });
  window.setTimeout(() => ghost.remove(), ms + 40);
}

export function playForwardChromeMorph(before: Shot, direction: "in" | "out", ms: number) {
  const root = pane();
  if (!root) return;
  const people = box(root.querySelector<HTMLElement>(".thread-people:not(.is-under):not(.is-away)"));
  const addressing = box(root.querySelector<HTMLElement>(".composer-addressing"));
  const button = box(root.querySelector<HTMLElement>(".forward-reopen-btn")) ?? chipHome;
  if (direction === "in" && before.button && before.buttonNode && people) {
    fly(before.buttonNode, before.button, people, ms);
  }
  if (direction === "out" && before.people && before.peopleNode && button) {
    fly(before.peopleNode, before.people, button, ms);
  }
  if (before.addressing && before.addressingNode && addressing) {
    fly(before.addressingNode, before.addressing, addressing, ms);
  }
  if (before.people && before.peopleNode && people && direction === "in") {
    fly(before.peopleNode, before.people, people, ms);
  }
}
