/** Remote mail images load unless a privacy gate turns them off. */
let allowed = true;

export function remoteImagesAllowed(): boolean {
  return allowed;
}

export function setRemoteImagesAllowed(on: boolean): void {
  allowed = on;
}
