import { expect, it } from 'vitest'
import { checkedPractice } from './library'

const key = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const first = { id:key(3), currentHp:17 }
const second = { id:key(4), currentHp:24 }
const pair = { id:key(1), profileId:key(2), revision:2, profileRevision:1, maxHp:24,
  name:'Hound', emblem:'wolf', fighters:[first,second] }

it('checks identity, source, exact pair size and HP bounds before rendering', () => {
  expect(checkedPractice(pair,key(2),key(1))).toEqual(pair)
  expect(() => checkedPractice(pair,key(5))).toThrow()
  expect(() => checkedPractice(pair,key(2),key(5))).toThrow()
  for (const fighters of [[first,first], [second], [first,second,first],
    [first,{ ...second, currentHp:25 }], [second,{ ...first,currentHp:-1 }]]) {
    expect(() => checkedPractice({ ...pair, fighters },key(2))).toThrow()
  }
})
