export interface User {
  id: number
  name: string
}

const users: User[] = [
  { id: 1, name: 'Ali' },
  { id: 2, name: 'Sara' },
]

export function listUsers(): User[] {
  return users
}

export function getUser(id: number): User | undefined {
  return users.find(u => u.id === id)
}
