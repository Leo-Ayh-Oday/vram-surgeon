export default class InjectedModerateAxeBuilder {
  withTags() { return this; }
  async analyze() {
    return {
      violations: [{
        id: 'audit-fixture-moderate',
        impact: 'moderate',
        help: 'Injected moderate result for exit-gate verification',
        nodes: [{ target: ['main'], failureSummary: 'Injected moderate violation; not a product finding' }],
      }],
    };
  }
}
