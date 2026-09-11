/**
 * How plan copy refers to the driver.
 *
 * Planning for yourself it is "you", the voice the app has always used. When
 * someone else drives, the same sentences name them instead: a rider or an
 * organizer reading the plan must not be told they're the one at the wheel.
 */
export interface Voice {
  /** The reader is the driver. */
  self: boolean
  /** "you" / "Priya", as subject or object. */
  who: string
  /** "You" / "Priya", to start a sentence. */
  Who: string
  /** "your" / "Priya's" */
  whose: string
  /** "Your" / "Priya's" */
  Whose: string
  /** The verb that agrees: v('handle', 'handles'). */
  v: (self: string, other: string) => string
}

export function voice(driverName?: string): Voice {
  const name = driverName?.trim()
  if (!name) return { self: true, who: 'you', Who: 'You', whose: 'your', Whose: 'Your', v: (self) => self }
  return { self: false, who: name, Who: name, whose: `${name}'s`, Whose: `${name}'s`, v: (_, other) => other }
}

/**
 * The same choice for share texts, which the driver sends in the first person
 * ("I'll swing by your place"). When whoever sends one isn't driving, it names
 * the driver instead ("Priya will swing by your place").
 */
export interface Speaker {
  self: boolean
  /** "I" / "Priya" */
  I: string
  /** "me" / "Priya" */
  me: string
  /** "my" / "Priya's" */
  my: string
  /** "mine" / "Priya's" */
  mine: string
  /** The verb that agrees: v('grab', 'grabs'). */
  v: (self: string, other: string) => string
}

export function speaker(driverName?: string): Speaker {
  const name = driverName?.trim()
  if (!name) return { self: true, I: 'I', me: 'me', my: 'my', mine: 'mine', v: (self) => self }
  const theirs = `${name}'s`
  return { self: false, I: name, me: name, my: theirs, mine: theirs, v: (_, other) => other }
}
