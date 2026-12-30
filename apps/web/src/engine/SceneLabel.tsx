import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Vector3, type Group } from 'three'
import type { SceneToken } from './sceneData'

export function SceneLabel({ text, group, token }: {
  text: string
  group: RefObject<Group | null>
  token?: SceneToken
}) {
  const canvas = useThree((state) => state.gl.domElement)
  const invalidate = useThree((state) => state.invalidate)
  const label = useRef<HTMLSpanElement | null>(null)
  const wide = token?.size ?? 1
  const point = useMemo(() => new Vector3(), [])
  useLayoutEffect(() => {
    const element = document.createElement('span')
    element.className = token ? 'token-label' : 'token-label map-pin'
    element.setAttribute('aria-hidden', 'true')
    if (token) {
      element.dataset.tokenId = token.id
      element.dataset.cell = `${token.cell.x},${token.cell.y},${token.cell.z}`
    }
    element.textContent = text
    // Frames run on demand. Request one to place the label, and hide it in the corner until then.
    element.style.visibility = 'hidden'
    canvas.parentElement?.appendChild(element)
    label.current = element
    invalidate()
    return () => {
      element.remove()
      label.current = null
    }
  }, [canvas, invalidate, text, token])
  useFrame(({ camera, size }) => {
    const element = label.current
    const node = group.current
    if (!element || !node) return
    camera.updateMatrixWorld()
    node.getWorldPosition(point).project(camera)
    const left = Math.round((point.x + 1) * size.width / 2)
    const top = Math.round((1 - point.y) * size.height / 2 - camera.zoom * 0.5 * wide - 3)
    const transform = `translate(${left}px, ${top}px) translate(-50%, -100%)`
    if (element.style.transform !== transform) element.style.transform = transform
    element.style.visibility = node.visible ? '' : 'hidden'
  })
  return null
}
