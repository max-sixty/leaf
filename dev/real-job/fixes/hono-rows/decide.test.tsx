/** @jsxImportSource ../ */
import { JSDOM } from 'jsdom'
import { memo, useState } from '..'
import { flushSync, render } from '.'

type Set<T> = (value: T) => void

describe('decide', () => {
  let root: HTMLElement
  beforeEach(() => {
    const dom = new JSDOM('<html><body><div id="root"></div></body></html>')
    global.document = dom.window.document
    global.HTMLElement = dom.window.HTMLElement
    global.SVGElement = dom.window.SVGElement
    global.Text = dom.window.Text
    root = document.getElementById('root') as HTMLElement
  })

  const list = (isMemo: boolean, after?: () => unknown) => {
    const row: Record<string, Set<number>> = {}
    let order: Set<string[]> = () => {}
    const Plain = ({ id }: { id: string }) => {
      const [n, set] = useState(0)
      row[id] = set
      return n < 0 ? null : (
        <li>
          {id}
          {n}
        </li>
      )
    }
    const Row = isMemo ? memo(Plain) : Plain
    const After = after as () => any
    const List = () => {
      const [ids, set] = useState(['a', 'b', 'c', 'd'])
      order = set
      return (
        <ul>
          {ids.map((id) => (
            <Row key={id} id={id} />
          ))}
          {after ? <After /> : null}
        </ul>
      )
    }
    render(<List />, root)
    return {
      sort: (ids: string) => flushSync(() => order([...ids])),
      set: (id: string, n: number) => flushSync(() => row[id](n)),
      shows: () => root.textContent,
    }
  }

  it('told: a memo row changes after the list is sorted', () => {
    for (const id of 'abcd') {
      const l = list(true)
      l.sort('dcba')
      expect(l.shows()).toBe('d0c0b0a0')
      l.set(id, 1)
      expect(l.shows()).toBe('d0c0b0a0'.replace(`${id}0`, `${id}1`))
      render(<i />, root)
    }
  })

  it('every order of four memo rows, each row changed in turn', () => {
    const orders = (ids: string): string[] =>
      ids ? [...ids].flatMap((x) => orders(ids.replace(x, '')).map((o) => x + o)) : ['']
    const wrong: string[] = []
    for (const order of orders('abcd')) {
      const l = list(true)
      l.sort(order)
      for (const id of 'abcd') {
        l.set(id, 1)
      }
      if (l.shows() !== [...order].map((x) => `${x}1`).join('')) {
        wrong.push(`${order}: ${l.shows()}`)
      }
      render(<i />, root)
    }
    expect(wrong).toEqual([])
  })

  it('sorted twice', () => {
    const l = list(true)
    l.sort('dcba')
    l.sort('badc')
    l.set('a', 1)
    l.set('d', 1)
    expect(l.shows()).toBe('b0a1d1c0')
  })

  it('a row that shows nothing comes back in its new place', () => {
    const l = list(true)
    l.set('b', -1)
    l.sort('cbda')
    l.set('b', 2)
    expect(l.shows()).toBe('c0b2d0a0')
  })

  it('a row is taken out, another changes', () => {
    const l = list(true)
    l.sort('dba')
    l.set('b', 1)
    l.set('d', 1)
    expect(l.shows()).toBe('d1b1a0')
  })

  it('memo rows before a memo sibling', () => {
    const l = list(true, memo(() => <li>end</li>))
    l.sort('dcba')
    for (const id of 'abcd') {
      l.set(id, 1)
    }
    expect(l.shows()).toBe('d1c1b1a1end')
  })

  it('plain rows before a memo sibling', () => {
    const l = list(false, memo(() => <li>end</li>))
    l.set('a', -1)
    l.set('d', -1)
    l.sort('bdca')
    l.set('a', 1)
    l.set('d', 1)
    expect(l.shows()).toBe('b0d1c0a1end')
  })

  it('memo rows inside a memo group that moves', () => {
    const row: Record<string, Set<number>> = {}
    let order: Set<string[]> = () => {}
    const Row = ({ id }: { id: string }) => {
      const [n, set] = useState(0)
      row[id] = set
      return n < 0 ? null : (
        <b>
          {id}
          {n}
        </b>
      )
    }
    const Group = memo(({ g }: { g: string }) => (
      <>
        <Row id={`${g}1`} />
        <Row id={`${g}2`} />
      </>
    ))
    const App = () => {
      const [ids, set] = useState(['x', 'y', 'z'])
      order = set
      return (
        <div>
          {ids.map((g) => (
            <Group key={g} g={g} />
          ))}
        </div>
      )
    }
    render(<App />, root)
    flushSync(() => order(['z', 'y', 'x']))
    for (const id of ['x2', 'y2', 'z2']) {
      flushSync(() => row[id](-1))
      flushSync(() => row[id](5))
    }
    expect(root.textContent).toBe('z10z25y10y25x10x25')
  })

  it('plain rows, sorted and changed', () => {
    const l = list(false)
    l.sort('dcba')
    l.set('b', 1)
    expect(l.shows()).toBe('d0c0b1a0')
  })
})
