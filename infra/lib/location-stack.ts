import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as location from 'aws-cdk-lib/aws-location';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';

export interface LocationStackProps extends StackProps {
  config: SaathiEnvConfig;
}

/**
 * Amazon Location Service stack (NOT Google Maps):
 * - PlaceIndex for address autocomplete and geocoding
 * - RouteCalculator for distance & ETA
 * - Map resource for visual pin display
 *
 * Uses RequestBasedUsage pricing plan to keep dev/low-volume cost minimal.
 */
export class SaathiLocationStack extends Stack {
  public readonly placeIndex: location.CfnPlaceIndex;
  public readonly routeCalculator: location.CfnRouteCalculator;
  public readonly map: location.CfnMap;

  constructor(scope: Construct, id: string, props: LocationStackProps) {
    super(scope, id, props);
    const { config } = props;

    this.placeIndex = new location.CfnPlaceIndex(this, 'SaathiPlaceIndex', {
      indexName: `saathi-${config.envName}-places`,
      dataSource: 'Here',
      pricingPlan: 'RequestBasedUsage',
      description: `Saathi (${config.envName}) India place autocomplete & geocoding`,
      dataSourceConfiguration: {
        intendedUse: 'Storage',
      },
    });

    this.routeCalculator = new location.CfnRouteCalculator(this, 'SaathiRouteCalculator', {
      calculatorName: `saathi-${config.envName}-routes`,
      dataSource: 'Here',
      pricingPlan: 'RequestBasedUsage',
      description: `Saathi (${config.envName}) distance & ETA calculation`,
    });

    this.map = new location.CfnMap(this, 'SaathiMap', {
      mapName: `saathi-${config.envName}-map`,
      pricingPlan: 'RequestBasedUsage',
      description: `Saathi (${config.envName}) display map`,
      configuration: {
        style: 'VectorHereExplore',
      },
    });

    new CfnOutput(this, 'PlaceIndexName', { value: this.placeIndex.indexName });
    new CfnOutput(this, 'RouteCalculatorName', { value: this.routeCalculator.calculatorName });
    new CfnOutput(this, 'MapName', { value: this.map.mapName });
  }
}
