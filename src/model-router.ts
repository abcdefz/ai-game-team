import type {
  GameTeamConfig,
  ModelEscalation,
  ModelRole,
  ProjectState,
  TemplateName,
} from './types.js';

const templateRoles: Record<TemplateName, ModelRole> = {
  brainstorm: 'planner',
  'write-gdd': 'planner',
  'plan-task': 'planner',
  'implement-task': 'executor',
  'test-build': 'tester',
  'review-feedback': 'reviewer',
  'diagnose-failure': 'reviewer',
};

export class ModelRouter {
  constructor(private readonly config: GameTeamConfig) {}

  roleFor(template: TemplateName): ModelRole {
    return templateRoles[template];
  }

  modelFor(template: TemplateName, state: ProjectState): {
    role: ModelRole;
    model: string;
    escalation?: ModelEscalation;
  } {
    const baseRole = this.roleFor(template);
    const failures = state.failureCounts?.[template] ?? 0;
    const shouldEscalate =
      failures >= 2 ||
      (template === 'implement-task' && state.phase === 'testing');

    if (shouldEscalate && baseRole !== 'planner' && baseRole !== 'reviewer') {
      const toRole: ModelRole = template === 'test-build' ? 'reviewer' : 'planner';
      return {
        role: toRole,
        model: this.config.models[toRole],
        escalation: {
          template,
          fromRole: baseRole,
          toRole,
          reason: `Escalated after ${failures} failure(s) or higher-risk project phase.`,
          createdAt: new Date().toISOString(),
        },
      };
    }

    return {
      role: baseRole,
      model: this.config.models[baseRole],
    };
  }
}
