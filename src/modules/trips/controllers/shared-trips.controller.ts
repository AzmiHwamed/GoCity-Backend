import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseTitle } from '../../../common/response/api-response';
import { CurrentUser } from '../../auth/decorators';
import { Trip } from '../entities/trip.entity';
import { TripCoreSyncService } from '../services/trip-core-sync.service';

/** Trips shared with SmartTravel through TravelerCore. */
@ApiTags('Shared trips')
@ApiBearerAuth()
@Controller('shared-trips')
export class SharedTripsController {
  constructor(private readonly sync: TripCoreSyncService) {}

  @Get()
  @ApiOperation({
    summary: 'My SmartTravel trips that are not in GoCity yet',
    description: 'Also applies SmartTravel changes to trips that are already linked. Import one with POST /shared-trips/:id/import.',
  })
  @ResponseTitle('Shared trips fetched')
  available(@CurrentUser('id') userId: number) {
    return this.sync.available(userId);
  }

  @Post(':id/import')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add a SmartTravel trip to GoCity; later edits in either app sync the common details' })
  @ApiOkResponse({ type: Trip })
  @ResponseTitle('Trip imported')
  import(@CurrentUser('id') userId: number, @Param('id', ParseUUIDPipe) id: string): Promise<Trip> {
    return this.sync.import(userId, id);
  }
}
