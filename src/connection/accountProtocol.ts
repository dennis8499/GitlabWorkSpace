export interface GitLabAccount {
  id: string;
  baseUrl: string;
  userId: number;
  username: string;
  name: string;
  needsLogin: boolean;
  group?: { id: number; fullPath: string };
}

export interface AccountPanelIntent {
  id: string;
  startLogin: boolean;
  accountId?: string;
}

export type AccountOperation = 'login' | 'switch' | 'logout' | 'remove';
