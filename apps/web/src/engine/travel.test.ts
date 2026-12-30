import { expect, it } from 'vitest'
import { Vector3 } from 'three'
import { advance } from './travel'

const corner = () => [new Vector3(0, 0, 0), new Vector3(2, 0, 0), new Vector3(2, 0, 3)]

it('follows each leg instead of cutting the corner', () => {
  const position = new Vector3()
  const points = corner()
  advance(position, points, 1)
  expect(position.toArray()).toEqual([1, 0, 0])
  advance(position, points, 2)
  expect(position.toArray()).toEqual([2, 0, 1])
  expect(points).toHaveLength(1)
})

it('stops exactly on the last point, however large the step', () => {
  const position = new Vector3()
  const points = corner()
  advance(position, points, 100)
  expect(position.toArray()).toEqual([2, 0, 3])
  expect(points).toEqual([])
  advance(position, points, 1)
  expect(position.toArray()).toEqual([2, 0, 3])
})
