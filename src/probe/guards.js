// The workflow validator refuses unless it can read a snapshot that allows the move.
export async function validatorVerdict(readSnapshot) {
  try {
    const snapshot = await readSnapshot();
    if (snapshot?.allow === true) return { result: true };
    return {
      result: false,
      errorMessage: snapshot
        ? 'Catena probe: app storage was read and the snapshot blocks this transition'
        : 'Catena probe: app storage was read, there is no snapshot',
    };
  } catch (error) {
    console.error('Validator storage read failed', { name: error.name });
    return { result: false, errorMessage: 'Catena probe: app storage could not be read' };
  }
}
