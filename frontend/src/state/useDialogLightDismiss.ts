import { useEffect, type RefObject } from "react";

/**
 * 为原生 `<dialog closedby="any">` 提供标准轻触关闭降级：
 * 仅在不支持 `HTMLDialogElement.prototype.closedBy` 的浏览器上生效，
 * 且要求 pointerdown 与 pointerup 均落在弹窗盒外，避免选中文本拖到遮罩时误关闭。
 */
export function useDialogLightDismiss(dialogRef: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg || "closedBy" in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dlg.open) {
        dlg.close();
      }
      pressedOutside = false;
    };

    dlg.addEventListener("pointerdown", onDown);
    dlg.addEventListener("pointerup", onUp);
    return () => {
      dlg.removeEventListener("pointerdown", onDown);
      dlg.removeEventListener("pointerup", onUp);
    };
  }, [dialogRef]);
}
