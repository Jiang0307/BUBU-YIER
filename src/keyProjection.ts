import { scene, type Character } from "./bearScene";
import { createKeycapProjection, type KeyPlacement } from "./keyboard";

const maxProjections = 6;

export function showKeyProjection(
	layer: HTMLElement,
	key: KeyPlacement,
	character: Character,
	devicesFacePet: boolean,
	mirrored = false,
): void {
	const { canvas, center, width, light } = createKeycapProjection(
		key,
		character,
		devicesFacePet,
	);
	const origin = document.createElement("span");
	origin.className = "key-projection-origin";
	const leftPercent =
		((mirrored ? scene.width - center.x : center.x) / scene.width) * 100;
	origin.style.left = `${leftPercent}%`;
	origin.style.top = `${(center.y / scene.height) * 100}%`;
	origin.style.setProperty("--key-width", String(key.width));
	origin.style.setProperty(
		"--keycap-width",
		`${(width / scene.width) * 100}cqw`,
	);
	if (key.code === "Space")
		origin.style.setProperty("--keycap-scale", "1.35");
	if (character === "一二") {
		origin.style.setProperty("--beam", light.released);
		origin.style.setProperty("--beam-shadow", light.pressed);
	}
	const beam = document.createElement("span");
	beam.className = "key-projection-beam";
	canvas.className = "projected-keycap";
	canvas.addEventListener("animationend", () => origin.remove(), {
		once: true,
	});
	origin.append(beam, canvas);
	if (layer.childElementCount >= maxProjections)
		layer.firstElementChild?.remove();
	layer.append(origin);
}
