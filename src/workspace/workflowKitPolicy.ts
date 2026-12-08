export interface WorkflowKitPolicy {
  allowed: boolean;
  mode?: 'group' | 'repository';
  reason?: string;
  action?: 'openWorkspace';
  settingTarget: 'workspace' | 'user';
}

export interface WorkflowKitPolicyInput {
  profile?: 'group' | 'repository';
  workspaceChanging?: boolean;
  hasWorkspace: boolean;
}
