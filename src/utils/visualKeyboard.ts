export function trackVisualKeyboard() {
  let baselineHeight = 0
  let baselineWidth = 0

  return (editing: boolean) => {
    const { innerWidth, innerHeight, visualViewport } = window
    if (!editing || innerWidth !== baselineWidth) baselineHeight = innerHeight
    else baselineHeight = Math.max(baselineHeight, innerHeight)
    baselineWidth = innerWidth

    const height = visualViewport?.height ?? innerHeight
    const top = visualViewport?.offsetTop ?? 0
    const bottom = editing ? Math.max(0, Math.round(innerHeight - height - top)) : 0
    // An embedded WebView can shrink the layout viewport instead of just the visible area.
    const layoutShrink = editing ? baselineHeight - innerHeight : 0
    const open = (editing && innerHeight - height > 120) || layoutShrink > 120
    return { open, top: open ? top : 0, bottom }
  }
}
